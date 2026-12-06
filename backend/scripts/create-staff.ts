import { hash, argon2id } from 'argon2';
import { prisma } from '../src/config/database.js';
import { provisionStaffSchema } from '../src/modules/identity/identity.schemas.js';

const input = provisionStaffSchema.safeParse({
    email: process.env.STAFF_CREATE_EMAIL,
    password: process.env.STAFF_CREATE_PASSWORD,
    role: process.env.STAFF_CREATE_ROLE ?? 'RECEPTIONIST',
});
delete process.env.STAFF_CREATE_PASSWORD;

try {
    if (!input.success) {
        console.error(
            'Set STAFF_CREATE_EMAIL, STAFF_CREATE_PASSWORD (12–128 characters), and optionally STAFF_CREATE_ROLE (ADMIN or RECEPTIONIST).',
        );
        process.exitCode = 1;
    } else {
        await prisma.staffUser.create({
            data: {
                normalizedEmail: input.data.email,
                passwordHash: await hash(input.data.password, { type: argon2id }),
                role: input.data.role,
            },
        });
        console.log('Staff account created. Existing accounts are never overwritten.');
    }
} catch {
    console.error(
        'Staff account could not be created. Check the database and ensure the email is unique.',
    );
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}

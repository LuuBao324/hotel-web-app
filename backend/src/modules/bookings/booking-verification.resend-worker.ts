import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { readResendConfig } from '../notifications/resend.config.js';
import { createVerificationWorker } from './booking-verification.worker.js';
import { createVerificationResendDelivery } from './booking-verification.resend-delivery.js';

try {
    if (
        !env.GUEST_VERIFICATION_ENABLED ||
        !env.GUEST_VERIFICATION_SECRET ||
        env.GUEST_VERIFICATION_CHANNEL !== 'RESEND'
    )
        throw new Error('Resend guest verification preview is not enabled.');
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--id' || !z.uuid().safeParse(args[1]).success)
        throw new Error('Use verification:resend -- --id <grant UUID>.');
    const config = readResendConfig(process.env);
    const worker = createVerificationWorker(
        prisma,
        env.GUEST_VERIFICATION_SECRET,
        env.WEB_ORIGIN,
        createVerificationResendDelivery(prisma, config),
        { channel: 'RESEND', grantId: args[1] },
    );
    console.log('Resend verification attempt finished.', { result: await worker.processOne() });
} catch {
    console.error(
        'Resend verification worker failed. Check configuration and arguments. No credentials or message contents were logged.',
    );
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}

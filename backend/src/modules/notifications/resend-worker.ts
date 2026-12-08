import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { createNotificationWorker } from './notification-worker.js';
import { createResendDelivery } from './resend-delivery.js';
import { readResendConfig } from './resend.config.js';

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--id' || !z.uuid().safeParse(args[1]).success)
        throw new Error('Use notifications:resend -- --id <outbox UUID>.');
    const config = readResendConfig(process.env);
    // Explicit single-event selection avoids draining a backlog to real recipients during setup.
    const worker = createNotificationWorker(prisma, createResendDelivery(prisma, config), {
        channel: 'RESEND',
        eventId: args[1],
    });
    console.log('Resend notification attempt finished.', { result: await worker.processOne() });
}
try {
    await main();
} catch {
    console.error(
        'Resend worker failed. Check environment, command arguments and database availability. No provider response or credentials were logged.',
    );
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}

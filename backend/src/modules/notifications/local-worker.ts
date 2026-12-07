import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { createLocalMailbox } from './local-mailbox.js';
import { createNotificationWorker } from './notification-worker.js';
import { createOutboxService } from './outbox.service.js';

async function main(): Promise<void> {
    if (
        env.NODE_ENV === 'production' ||
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname)
    ) {
        throw new Error(
            'The local notification worker requires a development/test environment and a loopback database.',
        );
    }
    const args = process.argv.slice(2);
    if (args[0] === '--retry' && args.length === 2) {
        const id = z.uuid().parse(args[1]);
        const retried = await createOutboxService(prisma).retryFailed(id);
        console.log(
            retried
                ? 'Failed notification returned to pending.'
                : 'No failed notification was changed.',
        );
        return;
    }
    if (args.length !== 0 && !(args.length === 1 && args[0] === '--once'))
        throw new Error('Use --once or --retry <outbox UUID>.');
    const directory = fileURLToPath(new URL('../../../.local/mailbox/', import.meta.url));
    const worker = createNotificationWorker(prisma, createLocalMailbox(directory));
    const counts = { processed: 0, failed: 0, 'lease-lost': 0 };
    // One bounded drain, not a daemon. Run again to process later/retryable work.
    for (let index = 0; index < 20; index++) {
        const result = await worker.processOne();
        if (result === 'idle') break;
        counts[result]++;
    }
    console.log('Local notification batch finished.', counts);
}
try {
    await main();
} catch {
    console.error(
        'Local notification worker failed. Check configuration and database availability; no message contents were logged.',
    );
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}

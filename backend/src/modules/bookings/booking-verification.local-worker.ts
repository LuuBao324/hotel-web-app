import { fileURLToPath } from 'node:url';
import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { createLocalMailbox } from '../notifications/local-mailbox.js';
import {
    createVerificationWorker,
    type VerificationMessage,
} from './booking-verification.worker.js';

try {
    if (
        !env.GUEST_VERIFICATION_ENABLED ||
        !env.GUEST_VERIFICATION_SECRET ||
        env.NODE_ENV === 'production' ||
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname)
    ) {
        throw new Error('Guest verification preview is not enabled for a local database.');
    }
    if (process.argv.slice(2).length !== 1 || process.argv[2] !== '--once')
        throw new Error('Use --once.');
    const sink = createLocalMailbox<VerificationMessage>(
        fileURLToPath(new URL('../../../.local/verification-mailbox/', import.meta.url)),
    );
    const worker = createVerificationWorker(
        prisma,
        env.GUEST_VERIFICATION_SECRET,
        env.WEB_ORIGIN,
        sink,
    );
    const counts = { processed: 0, failed: 0, 'lease-lost': 0 };
    for (let index = 0; index < 20; index++) {
        const result = await worker.processOne();
        if (result === 'idle') break;
        counts[result]++;
    }
    console.log('Local verification batch finished.', counts);
} catch {
    console.error(
        'Local verification worker failed. Check local configuration; no credentials or message contents were logged.',
    );
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}

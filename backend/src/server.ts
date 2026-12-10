import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { startVerificationProcessor } from './modules/bookings/booking-verification.processor.js';
import { startNotificationProcessor } from './modules/notifications/notification.processor.js';

const host = env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
const processors: { stop(): Promise<void> }[] = [];
const server = app.listen(env.PORT, host, () => {
    console.log(`Server is listening on ${host}:${env.PORT}`);
    const verification = startVerificationProcessor();
    const notifications = startNotificationProcessor();
    if (verification) processors.push(verification);
    if (notifications) processors.push(notifications);
});

server.on('error', (err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
});

let shuttingDown = false;
function shutdown(): void {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = setTimeout(() => process.exit(1), 30000);
    deadline.unref();
    const httpClosed = new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
    void (async () => {
        try {
            const results = await Promise.allSettled([
                httpClosed,
                ...processors.map((processor) => processor.stop()),
            ]);
            if (results.some((result) => result.status === 'rejected')) {
                console.error('An HTTP or verification task failed during shutdown.');
                process.exitCode = 1;
            }
            await prisma.$disconnect();
        } catch {
            console.error('Failed to finish server shutdown.');
            process.exitCode = 1;
        } finally {
            clearTimeout(deadline);
        }
    })();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

import { availabilityCache } from './modules/availability/availability.controller.js';
import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { startVerificationProcessor } from './modules/bookings/booking-verification.processor.js';
import { startNotificationProcessor } from './modules/notifications/notification.processor.js';
import { createServer } from 'node:http';
import { createChatRealtimeServer } from './modules/conversations/conversations.realtime.js';
import { createConversationService } from './modules/conversations/conversations.service.js';
import { createIdentityService } from './modules/identity/identity.service.js';
import { createPostgresRateLimiter } from './shared/postgres-rate-limit.js';

const host = env.BIND_HOST ?? (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const processors: { stop(): Promise<void> }[] = [];
const server = createServer(app);
const conversationService = createConversationService(prisma);
const realtime = env.CHAT_ENABLED
    ? createChatRealtimeServer(server, env.WEB_ORIGIN, conversationService, {
          identity: createIdentityService(prisma, env.STAFF_JWT_SECRET),
          limit: createPostgresRateLimiter(prisma, env.STAFF_JWT_SECRET, 'chat-realtime'),
          trustProxyHops: env.TRUST_PROXY_HOPS,
      })
    : undefined;

server.listen(env.PORT, host, () => {
    console.log(`Server is running on http://${host}:${env.PORT}`);

    const verification = startVerificationProcessor();
    const notification = startNotificationProcessor();

    if (verification) processors.push(verification);
    if (notification) processors.push(notification);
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
        const onClosed = (error?: Error) => {
            if (error) reject(error);
            else resolve();
        };

        if (realtime) {
            void realtime.close(onClosed);
        } else {
            server.close(onClosed);
        }
    });

    void (async () => {
        try {
            const results = await Promise.allSettled([
                httpClosed,
                ...processors.map((processor) => processor.stop()),
            ]);

            if (results.some((result) => result.status === 'rejected')) {
                console.error('A server or background task failed during shutdown');
                process.exitCode = 1;
            }

            await prisma.$disconnect();
        } catch {
            console.error('Failed to finish server shutdown');
            process.exitCode = 1;
        } finally {
            availabilityCache.close();
            clearTimeout(deadline);
        }
    })();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

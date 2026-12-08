import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';

const host = env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
const server = app.listen(env.PORT, host, () => {
    console.log(`Server is listening on ${host}:${env.PORT}`);
});

server.on('error', (err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
});

function shutdown(): void {
    server.close(() => {
        void prisma.$disconnect().catch(() => {
            console.error('Failed to close database connections.');
            process.exitCode = 1;
        });
    });

    setTimeout(() => process.exit(1), 10000).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';

const server = app.listen(env.PORT, '127.0.0.1', () => {
    console.log(`Server is running on http://127.0.0.1:${env.PORT}`);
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

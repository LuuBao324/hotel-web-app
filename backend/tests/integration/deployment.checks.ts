import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import express from 'express';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { mountFrontend } from '../../src/middleware/frontend.js';
import { createBookingThrottle } from '../../src/middleware/booking-throttle.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { createPostgresRateLimiter } from '../../src/shared/postgres-rate-limit.js';

export async function runDeploymentChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
) {
    await context.test(
        'booking throttles share counters, trust only the nearest proxy and reset expired windows',
        async () => {
            const independent = new PrismaClient({
                adapter: new PrismaPg({ connectionString: url, max: 1 }),
            });
            const secret = randomUUID();
            const app = express();
            app.set('trust proxy', 1);
            app.post('/booking', createBookingThrottle(database, secret, 2), (_req, res) =>
                res.sendStatus(204),
            );
            app.post('/replica', createBookingThrottle(independent, secret, 2), (_req, res) =>
                res.sendStatus(204),
            );
            app.use(errorHandler);
            const server = app.listen(0, '127.0.0.1');
            await new Promise<void>((resolve) => server.once('listening', resolve));
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            const base = `http://127.0.0.1:${address.port}`;
            const send = (path: string, forwarded: string) =>
                fetch(`${base}${path}`, {
                    method: 'POST',
                    headers: { 'X-Forwarded-For': forwarded },
                });
            try {
                assert.equal((await send('/booking', '192.0.2.90, 198.51.100.7')).status, 204);
                assert.equal((await send('/replica', '192.0.2.91, 198.51.100.7')).status, 204);
                const blocked = await send('/booking', '192.0.2.92, 198.51.100.7');
                assert.equal(blocked.status, 429);
                assert.equal(blocked.headers.get('retry-after'), '900');
                assert.equal((await blocked.json()).code, 'RATE_LIMITED');
                assert.equal((await send('/booking', '198.51.100.8')).status, 204);
                const rows = await database.$queryRaw<
                    { key: string }[]
                >`SELECT key FROM auth_rate_limits WHERE attempts = 3`;
                assert.ok(rows.every((row) => /^[a-f0-9]{64}$/.test(row.key)));
                // Authentication uses a separate namespace even for the same scope and IP.
                await createPostgresRateLimiter(database, secret)('create-ip', '198.51.100.7', 1);
                await database.$executeRaw`UPDATE auth_rate_limits SET window_start = CURRENT_TIMESTAMP - INTERVAL '16 minutes' WHERE attempts = 3`;
                assert.equal((await send('/replica', '198.51.100.7')).status, 204);
            } finally {
                await new Promise<void>((resolve, reject) =>
                    server.close((error) => (error ? reject(error) : resolve())),
                );
                await independent.$disconnect();
            }
        },
    );

    await context.test(
        'SPA refreshes load HTML while missing assets and API paths stay errors',
        async () => {
            const directory = await mkdtemp(join(tmpdir(), 'hotel-frontend-'));
            await mkdir(join(directory, 'assets'));
            await writeFile(
                join(directory, 'index.html'),
                '<!doctype html><title>Hotel demo</title>',
            );
            await writeFile(join(directory, 'assets', 'index-abcdefgh.js'), 'console.log("demo");');
            await writeFile(join(directory, '.env'), 'PRIVATE_FILE');
            const app = express();
            app.use('/api', (_req, res) => res.status(404).json({ code: 'NOT_FOUND' }));
            mountFrontend(app, directory);
            app.use((_req, res) => res.status(404).json({ code: 'NOT_FOUND' }));
            const server = app.listen(0, '127.0.0.1');
            await new Promise<void>((resolve) => server.once('listening', resolve));
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            const base = `http://127.0.0.1:${address.port}`;
            try {
                for (const path of ['/', '/staff/bookings/demo']) {
                    const response = await fetch(`${base}${path}`, {
                        headers: { Accept: 'text/html' },
                    });
                    assert.equal(response.status, 200);
                    assert.equal(response.headers.get('cache-control'), 'no-cache');
                    assert.match(await response.text(), /Hotel demo/);
                }
                const asset = await fetch(`${base}/assets/index-abcdefgh.js`);
                assert.equal(
                    asset.headers.get('cache-control'),
                    'public, max-age=31536000, immutable',
                );
                for (const path of [
                    '/api/missing',
                    '/assets/missing.js',
                    '/.env',
                    '/.hidden/path',
                ]) {
                    const response = await fetch(`${base}${path}`, {
                        headers: { Accept: 'text/html' },
                    });
                    assert.equal(response.status, 404);
                    assert.equal((await response.json()).code, 'NOT_FOUND');
                }
            } finally {
                await new Promise<void>((resolve, reject) =>
                    server.close((error) => (error ? reject(error) : resolve())),
                );
                await rm(directory, { recursive: true, force: true });
            }
        },
    );
}

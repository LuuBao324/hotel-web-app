import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { TestContext } from 'node:test';
import { startPollingWorker } from '../../src/shared/polling-worker.js';

function gate() {
    let open = () => {};
    const promise = new Promise<void>((resolve) => {
        open = resolve;
    });
    return { promise, open };
}

export async function runVerificationProcessingChecks(context: TestContext) {
    await context.test(
        'automatic processing is serial and shutdown waits for the active delivery',
        async () => {
            const entered = gate();
            const finish = gate();
            let calls = 0;
            const worker = startPollingWorker(async () => {
                calls++;
                entered.open();
                await finish.promise;
                return 'processed';
            });
            await entered.promise;
            let stopped = false;
            const stopping = worker.stop().then(() => {
                stopped = true;
            });
            await Promise.resolve();
            assert.equal(calls, 1);
            assert.equal(stopped, false);
            finish.open();
            await stopping;
            assert.equal(stopped, true);
            assert.equal(calls, 1);
            await worker.stop();
        },
    );

    await context.test(
        'polling recovers after database errors, backs off and stops idle waits',
        async () => {
            const waiting = gate();
            const intervals: number[] = [];
            let calls = 0;
            let errors = 0;
            const worker = startPollingWorker(
                async () => {
                    calls++;
                    if (calls === 1) throw new Error('Fictional private database details');
                    return calls === 2 ? 'idle' : 'processed';
                },
                {
                    onError: () => {
                        errors++;
                    },
                    wait: async (milliseconds, signal) => {
                        intervals.push(milliseconds);
                        if (intervals.length < 3) return;
                        await new Promise<void>((resolve) => {
                            signal.addEventListener('abort', () => resolve(), { once: true });
                            waiting.open();
                        });
                    },
                },
            );
            await waiting.promise;
            await worker.stop();
            assert.deepEqual(intervals, [5000, 2000, 1000]);
            assert.equal(errors, 1);
            assert.equal(calls, 3);
        },
    );

    await context.test(
        'production verification requires its delivery worker and valid provider configuration',
        () => {
            const base = {
                ...process.env,
                NODE_ENV: 'production',
                WEB_ORIGIN: 'https://demo.example',
                GUEST_VERIFICATION_ENABLED: 'true',
                GUEST_VERIFICATION_SECRET: 'fictional-guest-secret-'.repeat(4),
                GUEST_VERIFICATION_CHANNEL: 'RESEND',
                GUEST_VERIFICATION_WORKER_ENABLED: 'true',
                RESEND_API_KEY: 're_fictional_config_check',
                RESEND_FROM_EMAIL: 'sender@example.test',
            };
            const check = (overrides: Record<string, string>) =>
                execFileSync(
                    process.execPath,
                    [
                        '--import',
                        'tsx',
                        '--input-type=module',
                        '-e',
                        "await import('./src/config/env.ts')",
                    ],
                    { env: { ...base, ...overrides }, stdio: 'pipe' },
                );
            assert.doesNotThrow(() => check({}));
            assert.doesNotThrow(() =>
                check({ NOTIFICATION_CHANNEL: 'RESEND', NOTIFICATION_WORKER_ENABLED: 'true' }),
            );
            assert.throws(() =>
                check({ NOTIFICATION_CHANNEL: 'LOCAL', NOTIFICATION_WORKER_ENABLED: 'true' }),
            );
            assert.doesNotThrow(() =>
                check({
                    GUEST_VERIFICATION_ENABLED: 'false',
                    GUEST_VERIFICATION_WORKER_ENABLED: 'false',
                    NOTIFICATION_CHANNEL: 'RESEND',
                    NOTIFICATION_WORKER_ENABLED: 'true',
                }),
            );
            for (const overrides of [
                { GUEST_VERIFICATION_CHANNEL: 'LOCAL' },
                { GUEST_VERIFICATION_WORKER_ENABLED: 'false' },
                { GUEST_VERIFICATION_SECRET: '' },
                { RESEND_API_KEY: '' },
                { RESEND_FROM_EMAIL: 'invalid' },
                { WEB_ORIGIN: 'http://demo.example' },
                { GUEST_VERIFICATION_ENABLED: 'false' },
            ])
                assert.throws(() => check(overrides));
            assert.throws(() =>
                check({
                    NODE_ENV: 'development',
                    DATABASE_URL: 'postgresql://fictional:fictional@db.example.test/hotel',
                }),
            );
            assert.doesNotThrow(() =>
                check({
                    GUEST_VERIFICATION_ENABLED: 'false',
                    GUEST_VERIFICATION_WORKER_ENABLED: 'false',
                    GUEST_VERIFICATION_SECRET: 'x'.repeat(64),
                    RESEND_API_KEY: '',
                }),
            );
        },
    );
}

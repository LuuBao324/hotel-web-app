import { setTimeout as delay } from 'node:timers/promises';

type WorkerResult = 'idle' | 'processed' | 'failed' | 'lease-lost';

export function startPollingWorker(
    processOne: () => Promise<WorkerResult>,
    options: {
        wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
        onError?: () => void;
    } = {},
) {
    const controller = new AbortController();
    const wait =
        options.wait ??
        (async (milliseconds, signal) => {
            await delay(milliseconds, undefined, { signal });
        });
    const completion = (async () => {
        while (!controller.signal.aborted) {
            let interval = 2000;
            try {
                const result = await processOne();
                // One request at a time per process, with a pause between attempts.
                interval = result === 'idle' ? 2000 : 1000;
            } catch {
                interval = 5000;
                options.onError?.();
            }
            if (controller.signal.aborted) break;
            try {
                await wait(interval, controller.signal);
            } catch {
                if (!controller.signal.aborted) throw new Error('Worker polling wait failed.');
            }
        }
    })();
    // Attach immediately so a fatal scheduler failure cannot become an unhandled rejection.
    void completion.catch(() => {
        options.onError?.();
    });
    return {
        async stop(): Promise<void> {
            controller.abort();
            // Finish any in-flight delivery/receipt before the caller disconnects PostgreSQL.
            await completion;
        },
    };
}

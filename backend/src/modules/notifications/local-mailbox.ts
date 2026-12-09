import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { NotificationMessage } from './notification-message.js';
import { NotificationFailure } from './notification-errors.js';

export function createLocalMailbox<Message extends { outboxId: string } = NotificationMessage>(
    directory: string,
) {
    return async (message: Message): Promise<void> => {
        if (!z.uuid().safeParse(message.outboxId).success)
            throw new NotificationFailure('MESSAGE_DATA_INVALID');
        const destination = join(directory, `${message.outboxId}.json`);
        const temporary = join(directory, `${message.outboxId}.${randomUUID()}.tmp`);
        const content = JSON.stringify(message, null, 4) + '\n';
        try {
            await mkdir(directory, { recursive: true });
            await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
            try {
                // A hard link publishes a complete file atomically and never replaces an existing delivery.
                await link(temporary, destination);
            } catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST'))
                    throw error;
                if ((await readFile(destination, 'utf8')) !== content)
                    throw new NotificationFailure('LOCAL_MESSAGE_CONFLICT');
            }
        } catch (error) {
            if (error instanceof NotificationFailure) throw error;
            throw new NotificationFailure('LOCAL_DELIVERY_FAILED');
        } finally {
            await unlink(temporary).catch(() => undefined);
        }
    };
}

import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLocalMailbox } from '../notifications/local-mailbox.js';
import { readResendConfig } from '../notifications/resend.config.js';
import { sendResendEmail } from '../notifications/resend-transport.js';
import type { StaffRecoveryMail } from './identity.service.js';

export function createStaffRecoveryMail(channel: 'LOCAL' | 'RESEND'): StaffRecoveryMail {
    const localMailbox = createLocalMailbox<{
        outboxId: string;
        to: string[];
        subject: string;
        text: string;
    }>(fileURLToPath(new URL('../../../.local/staff-recovery-mailbox/', import.meta.url)));
    const resend = channel === 'RESEND' ? readResendConfig(process.env) : null;

    return async (email, code, purpose) => {
        const subject =
            purpose === 'verify'
                ? 'Verify your Serein staff email'
                : purpose === 'activate'
                  ? 'Activate your Serein staff account'
                  : 'Reset your Serein staff password';
        const text = `${subject}\n\nYour one-time code is ${code}. It expires in ${purpose === 'activate' ? 30 : 10} minutes.\nIf you did not request this code, you can ignore this message.`;
        const id = randomUUID();
        const message = { to: [email], subject, text };
        if (resend) {
            await sendResendEmail(
                resend.apiKey,
                { ...message, from: resend.fromEmail },
                `staff-recovery-${id}`,
            );
            return;
        }
        await localMailbox({ ...message, outboxId: id });
    };
}

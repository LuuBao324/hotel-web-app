import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export interface VnpayConfig {
    merchantCode: string;
    secret: string;
    returnUrl: string;
}
const configSchema = z.object({
    VNPAY_SANDBOX_ENABLED: z.enum(['true', 'false']).default('false'),
    VNPAY_TMN_CODE: z
        .string()
        .regex(/^[A-Za-z0-9]{8}$/)
        .optional(),
    VNPAY_HASH_SECRET: z.string().min(16).max(256).optional(),
});
export function readVnpayConfig(
    raw: Record<string, unknown>,
    webOrigin: string,
): VnpayConfig | null {
    if (raw.VNPAY_SANDBOX_ENABLED === 'false' || raw.VNPAY_SANDBOX_ENABLED === undefined)
        return null;
    const config = configSchema.parse(raw);
    if (config.VNPAY_SANDBOX_ENABLED === 'false') return null;
    if (!config.VNPAY_TMN_CODE || !config.VNPAY_HASH_SECRET)
        throw new Error('VNPAY_TMN_CODE and VNPAY_HASH_SECRET are required for sandbox payments.');
    return {
        merchantCode: config.VNPAY_TMN_CODE,
        secret: config.VNPAY_HASH_SECRET,
        returnUrl: `${webOrigin}/api/v1/payments/vnpay/return`,
    };
}
function encode(value: string) {
    return encodeURIComponent(value).replace(/%20/g, '+');
}
export function vnpaySignature(values: Record<string, string>, secret: string): string {
    const data = Object.keys(values)
        .filter((key) => key !== 'vnp_SecureHash' && key !== 'vnp_SecureHashType')
        .sort()
        .map((key) => `${encode(key)}=${encode(values[key])}`)
        .join('&');
    return createHmac('sha512', secret).update(data, 'utf8').digest('hex');
}
function hotelTimestamp(date: Date): string {
    return new Date(date.getTime() + 7 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 19)
        .replace(/[-:T]/g, '');
}
export function vnpayPaymentUrl(
    config: VnpayConfig,
    attempt: { id: string; amountVnd: bigint; createdAt: Date; expiresAt: Date },
    ip: string,
) {
    const values = {
        vnp_Version: '2.1.0',
        vnp_Command: 'pay',
        vnp_TmnCode: config.merchantCode,
        vnp_Amount: (attempt.amountVnd * 100n).toString(),
        vnp_CurrCode: 'VND',
        vnp_TxnRef: attempt.id.replaceAll('-', ''),
        vnp_OrderInfo: `Sandbox hotel payment ${attempt.id}`,
        vnp_OrderType: 'other',
        vnp_Locale: 'en',
        vnp_ReturnUrl: config.returnUrl,
        vnp_IpAddr: ip,
        vnp_CreateDate: hotelTimestamp(attempt.createdAt),
        vnp_ExpireDate: hotelTimestamp(attempt.expiresAt),
    };
    const query = new URLSearchParams({
        ...values,
        vnp_SecureHash: vnpaySignature(values, config.secret),
    });
    return `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?${query}`;
}
export function decodeVnpayReference(value: string): string | null {
    if (!/^[a-f0-9]{32}$/i.test(value)) return null;
    const id =
        `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`.toLowerCase();
    return z.uuid().safeParse(id).success ? id : null;
}
export function verifyVnpayQuery(raw: unknown, config: VnpayConfig): Record<string, string> | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const values: Record<string, string> = {};
    const entries = Object.entries(raw);
    if (entries.length > 30) return null;
    for (const [key, value] of entries) {
        if (!/^vnp_[A-Za-z0-9]+$/.test(key) || typeof value !== 'string' || value.length > 1024)
            return null;
        values[key] = value;
    }
    const signature = values.vnp_SecureHash;
    if (
        !signature ||
        !/^[0-9a-f]{128}$/i.test(signature) ||
        values.vnp_TmnCode !== config.merchantCode
    )
        return null;
    const expected = vnpaySignature(values, config.secret);
    if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) return null;
    if (
        !decodeVnpayReference(values.vnp_TxnRef ?? '') ||
        !/^[1-9][0-9]{0,11}$/.test(values.vnp_Amount ?? '') ||
        !/^[0-9]{2}$/.test(values.vnp_ResponseCode ?? '') ||
        !/^[0-9]{2}$/.test(values.vnp_TransactionStatus ?? '') ||
        !/^[0-9]{1,15}$/.test(values.vnp_TransactionNo ?? '')
    )
        return null;
    return values;
}

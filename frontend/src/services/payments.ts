import { StaffBookingApiError } from './staff-bookings.ts';

export interface PaymentBody {
    operationId: string;
    expectedVersion: number;
    amountVnd: string;
    method: 'CASH' | 'BANK_TRANSFER';
    externalReference?: string;
    note: string;
    acknowledged: true;
}
export interface PaymentIntent {
    kind: 'COLLECTION' | 'REFUND';
    body: PaymentBody;
}
export interface PaymentEntry {
    id: string;
    kind: 'COLLECTION' | 'REFUND';
    method: 'CASH' | 'BANK_TRANSFER';
    amountVnd: string;
    externalReference: string | null;
    note: string;
    staffUserId: string;
    operationId: string;
    createdAt: string;
}
export interface PaymentBalance {
    bookingId: string;
    bookingVersion: number;
    currency: 'VND';
    agreementTotalVnd: string;
    serviceChargesVnd: string;
    totalVnd: string;
    collectedVnd: string;
    refundedVnd: string;
    netPaidVnd: string;
    outstandingVnd: string;
    creditVnd: string;
    canCollect: boolean;
    entries: PaymentEntry[];
    onlineAvailable: boolean;
    sandboxPaidVnd: string;
    attempts: SandboxAttempt[];
}
export interface SandboxAttempt {
    id: string;
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED';
    amountVnd: string;
    expiresAt: string;
    requiresReview: boolean;
}
export interface OnlineInput {
    operationId: string;
    expectedVersion: number;
    acknowledged: true;
}
export interface OnlineReceipt {
    attemptId: string;
    amountVnd: string;
    expiresAt: string;
    paymentUrl: string;
    status: SandboxAttempt['status'];
    sandbox: true;
}
export function parseSandboxAttempts(value: unknown): SandboxAttempt[] {
    if (!Array.isArray(value) || value.length > 200) unknownResult();
    const rows: SandboxAttempt[] = [];
    for (const row of value) {
        if (
            !object(row) ||
            !uuid(row.id) ||
            (row.status !== 'PENDING' &&
                row.status !== 'SUCCEEDED' &&
                row.status !== 'FAILED' &&
                row.status !== 'EXPIRED') ||
            !amount(row.amountVnd) ||
            row.amountVnd === '0' ||
            typeof row.expiresAt !== 'string' ||
            !Number.isFinite(Date.parse(row.expiresAt)) ||
            typeof row.requiresReview !== 'boolean' ||
            rows.some((entry) => entry.id === row.id)
        )
            unknownResult();
        rows.push({
            id: row.id,
            status: row.status,
            amountVnd: row.amountVnd,
            expiresAt: row.expiresAt,
            requiresReview: row.requiresReview,
        });
    }
    return rows;
}
export function parseOnlineReceipt(value: unknown): OnlineReceipt {
    if (!object(value) || !object(value.data)) unknownResult();
    const row = value.data;
    if (
        !uuid(row.attemptId) ||
        !amount(row.amountVnd) ||
        row.amountVnd === '0' ||
        row.sandbox !== true ||
        typeof row.paymentUrl !== 'string' ||
        typeof row.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(row.expiresAt)) ||
        (row.status !== 'PENDING' &&
            row.status !== 'SUCCEEDED' &&
            row.status !== 'FAILED' &&
            row.status !== 'EXPIRED')
    )
        unknownResult();
    let url: URL;
    try {
        url = new URL(row.paymentUrl);
    } catch {
        unknownResult();
    }
    if (
        url.origin !== 'https://sandbox.vnpayment.vn' ||
        url.pathname !== '/paymentv2/vpcpay.html' ||
        url.username ||
        url.password ||
        url.searchParams.get('vnp_TxnRef') !== row.attemptId.replaceAll('-', '') ||
        url.searchParams.get('vnp_Amount') !== (BigInt(row.amountVnd) * 100n).toString()
    )
        unknownResult();
    return {
        attemptId: row.attemptId,
        amountVnd: row.amountVnd,
        expiresAt: row.expiresAt,
        paymentUrl: row.paymentUrl,
        status: row.status,
        sandbox: true,
    };
}
function object(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
function uuid(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
function amount(value: unknown): value is string {
    return typeof value === 'string' && /^(0|[1-9][0-9]{0,17})$/.test(value);
}
function version(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function unknownResult(): never {
    throw new StaffBookingApiError(
        0,
        'RESULT_UNKNOWN',
        'Payment result is unknown. Retry the saved request; do not record the money again.',
    );
}
export function parsePaymentIntent(value: unknown): PaymentIntent | null {
    if (
        !object(value) ||
        (value.kind !== 'COLLECTION' && value.kind !== 'REFUND') ||
        !object(value.body)
    )
        return null;
    const body = value.body;
    if (
        !uuid(body.operationId) ||
        !version(body.expectedVersion) ||
        !amount(body.amountVnd) ||
        body.amountVnd === '0' ||
        (body.method !== 'CASH' && body.method !== 'BANK_TRANSFER') ||
        body.acknowledged !== true ||
        typeof body.note !== 'string' ||
        !body.note.trim() ||
        body.note.length > 300 ||
        (body.externalReference !== undefined &&
            (typeof body.externalReference !== 'string' ||
                !body.externalReference.trim() ||
                body.externalReference.length > 100)) ||
        (body.method === 'BANK_TRANSFER' && !body.externalReference)
    )
        return null;
    return {
        kind: value.kind,
        body: {
            operationId: body.operationId,
            expectedVersion: body.expectedVersion,
            amountVnd: body.amountVnd,
            method: body.method,
            note: body.note,
            acknowledged: true,
            ...(typeof body.externalReference === 'string'
                ? { externalReference: body.externalReference }
                : {}),
        },
    };
}
export function paymentIntentStore(
    staffId: string,
    bookingId: string,
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
) {
    const key = `hotel-payment:${staffId}:${bookingId}`;
    return {
        read() {
            const saved = storage.getItem(key);
            if (!saved) return null;
            const intent = parsePaymentIntent(JSON.parse(saved));
            if (!intent)
                throw new Error(
                    'Saved payment request is invalid. Contact an administrator before recording more money.',
                );
            return intent;
        },
        save(intent: PaymentIntent) {
            storage.setItem(key, JSON.stringify(intent));
        },
        clear() {
            storage.removeItem(key);
        },
    };
}
async function request(
    token: string,
    path: string,
    body?: PaymentBody | OnlineInput,
): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(`/api/v1/staff/bookings${path}`, {
            method: body ? 'POST' : 'GET',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(20000),
        });
    } catch {
        unknownResult();
    }
    let value: unknown;
    try {
        value = await response.json();
    } catch {
        unknownResult();
    }
    if (!response.ok) {
        if (response.status >= 500) unknownResult();
        const code =
            object(value) && typeof value.code === 'string' ? value.code : 'REQUEST_FAILED';
        const messages: Record<string, string> = {
            BOOKING_CHANGED: 'The booking changed. Reload the balance and review the entry again.',
            PAYMENT_EXCEEDS_BALANCE: 'The amount exceeds the remaining balance.',
            REFUND_EXCEEDS_PAID: 'The refund exceeds the net amount received.',
            PAYMENT_STATE_INVALID: 'New collections are unavailable for this booking state.',
            PAYMENT_HISTORY_LIMIT:
                'The payment history limit was reached. Contact an administrator.',
            IDEMPOTENCY_CONFLICT:
                'The saved request key conflicts. Review payment history with an administrator.',
            FORBIDDEN: 'Your current permissions do not allow this payment action.',
            VALIDATION_ERROR:
                'Check the whole VND amount, method, reference, note and confirmation.',
            PAYMENT_PENDING: 'A sandbox payment is pending. Refresh its status or wait for expiry.',
        };
        throw new StaffBookingApiError(
            response.status,
            code,
            response.status === 401
                ? 'Sign in to continue.'
                : (messages[code] ?? 'The payment request was rejected.'),
        );
    }
    return value;
}
export function parsePaymentBalance(value: unknown, bookingId: string): PaymentBalance {
    if (!object(value) || !object(value.data)) unknownResult();
    const data = value.data;
    if (
        data.bookingId !== bookingId ||
        !version(data.bookingVersion) ||
        data.currency !== 'VND' ||
        typeof data.canCollect !== 'boolean' ||
        !amount(data.agreementTotalVnd) ||
        !amount(data.collectedVnd) ||
        !amount(data.refundedVnd) ||
        !amount(data.netPaidVnd) ||
        !amount(data.outstandingVnd) ||
        !amount(data.creditVnd) ||
        !Array.isArray(data.entries) ||
        data.entries.length > 200
    )
        unknownResult();
    const entries: PaymentEntry[] = [];
    let collected = 0n;
    let refunded = 0n;
    for (const entry of data.entries) {
        if (
            !object(entry) ||
            !uuid(entry.id) ||
            !uuid(entry.staffUserId) ||
            !uuid(entry.operationId) ||
            (entry.kind !== 'COLLECTION' && entry.kind !== 'REFUND') ||
            (entry.method !== 'CASH' && entry.method !== 'BANK_TRANSFER') ||
            !amount(entry.amountVnd) ||
            entry.amountVnd === '0' ||
            typeof entry.note !== 'string' ||
            !(entry.externalReference === null || typeof entry.externalReference === 'string') ||
            typeof entry.createdAt !== 'string' ||
            !Number.isFinite(Date.parse(entry.createdAt)) ||
            entries.some((row) => row.id === entry.id || row.operationId === entry.operationId)
        )
            unknownResult();
        entries.push({
            id: entry.id,
            staffUserId: entry.staffUserId,
            operationId: entry.operationId,
            kind: entry.kind,
            method: entry.method,
            amountVnd: entry.amountVnd,
            note: entry.note,
            externalReference: entry.externalReference,
            createdAt: entry.createdAt,
        });
        if (entry.kind === 'COLLECTION') collected += BigInt(entry.amountVnd);
        else refunded += BigInt(entry.amountVnd);
    }
    const net = collected - refunded;
    const charges = data.serviceChargesVnd === undefined ? '0' : data.serviceChargesVnd;
    if (!amount(charges)) unknownResult();
    const total = BigInt(data.agreementTotalVnd) + BigInt(charges);
    if (data.totalVnd !== undefined && data.totalVnd !== total.toString()) unknownResult();
    if (typeof data.onlineAvailable !== 'boolean' || !amount(data.sandboxPaidVnd)) unknownResult();
    const attempts = parseSandboxAttempts(data.attempts);
    if (
        attempts
            .reduce(
                (sum, attempt) =>
                    sum + (attempt.status === 'SUCCEEDED' ? BigInt(attempt.amountVnd) : 0n),
                0n,
            )
            .toString() !== data.sandboxPaidVnd
    )
        unknownResult();
    if (
        net < 0n ||
        collected.toString() !== data.collectedVnd ||
        refunded.toString() !== data.refundedVnd ||
        net.toString() !== data.netPaidVnd ||
        (total > net ? total - net : 0n).toString() !== data.outstandingVnd ||
        (net > total ? net - total : 0n).toString() !== data.creditVnd
    )
        unknownResult();
    return {
        bookingId,
        bookingVersion: data.bookingVersion,
        currency: 'VND',
        agreementTotalVnd: data.agreementTotalVnd,
        serviceChargesVnd: charges,
        totalVnd: total.toString(),
        collectedVnd: data.collectedVnd,
        refundedVnd: data.refundedVnd,
        netPaidVnd: data.netPaidVnd,
        outstandingVnd: data.outstandingVnd,
        creditVnd: data.creditVnd,
        canCollect: data.canCollect,
        entries,
        onlineAvailable: data.onlineAvailable,
        sandboxPaidVnd: data.sandboxPaidVnd,
        attempts,
    };
}
export const paymentsApi = {
    async startOnline(token: string, id: string, input: OnlineInput) {
        return parseOnlineReceipt(
            await request(token, `/${encodeURIComponent(id)}/payment-attempts`, input),
        );
    },
    async read(token: string, id: string) {
        return parsePaymentBalance(await request(token, `/${encodeURIComponent(id)}/payments`), id);
    },
    async record(token: string, id: string, intent: PaymentIntent) {
        const value = await request(
            token,
            `/${encodeURIComponent(id)}/${intent.kind === 'COLLECTION' ? 'payments' : 'refunds'}`,
            intent.body,
        );
        if (!object(value) || !object(value.data)) unknownResult();
        const receipt = value.data;
        if (
            receipt.bookingId !== id ||
            receipt.operationId !== intent.body.operationId ||
            receipt.kind !== intent.kind ||
            receipt.amountVnd !== intent.body.amountVnd ||
            !uuid(receipt.entryId) ||
            receipt.bookingVersion !== intent.body.expectedVersion + 1
        )
            unknownResult();
        return receipt.entryId;
    },
};

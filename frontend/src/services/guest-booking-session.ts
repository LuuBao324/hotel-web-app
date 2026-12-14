import {
    GuestBookingApiError,
    type GuestBookingTransport,
    type GuestAccess,
    type GuestBooking,
    type GuestPreview,
} from './guest-booking-api.ts';
import { guestPaymentsApi } from './guest-payment-api.ts';
import type { OnlineInput } from './payments.ts';

export interface GuestBookingState {
    hasLink: boolean;
    requestSent: boolean;
    busy: boolean;
    message: string;
    verified: boolean;
    booking: GuestBooking | null;
    preview: GuestPreview | null;
    confirming: boolean;
    cancellationUncertain: boolean;
}
export function emptyGuestBookingState(): GuestBookingState {
    return {
        hasLink: false,
        requestSent: false,
        busy: false,
        message: '',
        verified: false,
        booking: null,
        preview: null,
        confirming: false,
        cancellationUncertain: false,
    };
}

export function createGuestBookingSession(
    api: GuestBookingTransport,
    state = emptyGuestBookingState(),
) {
    let verification: string | null = null;
    let access: GuestAccess | null = null;
    let revision = 0;
    let active: AbortController | null = null;
    let disposed = false;
    function forget() {
        revision++;
        active?.abort();
        active = null;
        access = null;
        verification = null;
        Object.assign(state, emptyGuestBookingState());
    }
    function begin() {
        if (state.busy || disposed) return null;
        active = new AbortController();
        state.busy = true;
        state.message = '';
        const version = ++revision;
        return {
            signal: active.signal,
            current: () => !disposed && revision === version,
            finish: () => {
                if (revision === version) {
                    state.busy = false;
                    active = null;
                }
            },
        };
    }
    function failure(error: unknown) {
        if (
            error instanceof GuestBookingApiError &&
            (error.status === 401 || error.status === 404)
        ) {
            access = null;
            state.verified = false;
            state.booking = null;
            state.preview = null;
            state.confirming = false;
            state.message = state.cancellationUncertain
                ? 'Access has ended. Request a new link to check whether your cancellation completed.'
                : error.message;
        } else
            state.message =
                error instanceof GuestBookingApiError
                    ? error.message
                    : 'We could not complete this request. Please try again.';
    }
    async function read(task: NonNullable<ReturnType<typeof begin>>, credentials: GuestAccess) {
        const booking = await api.detail(credentials, task.signal);
        if (!task.current()) return;
        const preview =
            booking.status === 'CONFIRMED' ? await api.preview(credentials, task.signal) : null;
        if (!task.current()) return;
        if (
            preview &&
            (preview.reference !== booking.reference || preview.status !== booking.status)
        )
            throw new GuestBookingApiError(
                0,
                'BOOKING_CHANGED',
                'Your booking has changed. Check its current status again.',
            );
        state.booking = booking;
        state.preview = preview;
        state.confirming = false;
        state.cancellationUncertain = false;
    }
    async function paymentRequest<T>(
        operation: (credentials: GuestAccess, signal: AbortSignal) => Promise<T>,
    ) {
        if (!access)
            throw new GuestBookingApiError(
                401,
                'BOOKING_ACCESS_DENIED',
                'Verify your booking access to continue.',
            );
        const credentials = access;
        const task = begin();
        if (!task)
            throw new GuestBookingApiError(
                409,
                'REQUEST_BUSY',
                'Wait for the current booking request.',
            );
        try {
            const result = await operation(credentials, task.signal);
            if (!task.current())
                throw new GuestBookingApiError(
                    401,
                    'BOOKING_ACCESS_DENIED',
                    'Booking access has ended.',
                );
            return result;
        } catch (error) {
            if (task.current()) failure(error);
            throw error;
        } finally {
            task.finish();
        }
    }
    return {
        state,
        async openOwned(credentials: GuestAccess) {
            forget();
            const task = begin();
            if (!task) return;
            access = credentials;
            state.verified = true;
            try {
                await read(task, credentials);
            } catch (error) {
                if (task.current()) failure(error);
            } finally {
                task.finish();
            }
        },
        paymentSummary() {
            return paymentRequest((credentials, signal) =>
                guestPaymentsApi.summary(credentials, signal),
            );
        },
        startPayment(input: OnlineInput) {
            return paymentRequest((credentials, signal) =>
                guestPaymentsApi.start(credentials, signal, input),
            );
        },
        forget,
        setLink(token: string | null, invalid = false) {
            if (disposed) return;
            forget();
            if (token && /^bv1_[A-Za-z0-9_-]{43}$/.test(token)) {
                verification = token;
                state.hasLink = true;
            } else if (invalid || token)
                state.message =
                    'This verification link could not be read safely. Request a fresh link.';
        },
        async request(reference: string, email: string) {
            const task = begin();
            if (!task) return;
            try {
                await api.request(
                    reference.trim().toUpperCase(),
                    email.trim().toLowerCase(),
                    task.signal,
                );
                if (task.current()) {
                    state.requestSent = true;
                    state.message =
                        'If those details match a booking, verification instructions will be prepared for the recorded email in the preview inbox.';
                }
            } catch (error) {
                if (task.current()) failure(error);
            } finally {
                task.finish();
            }
        },
        async verify() {
            if (!verification) return;
            const task = begin();
            if (!task) return;
            const token = verification;
            verification = null;
            state.hasLink = false;
            try {
                const result = await api.exchange(token, task.signal);
                if (!task.current()) return;
                access = result;
                state.verified = true;
                await read(task, result);
            } catch (error) {
                if (task.current()) {
                    if (access) failure(error);
                    else
                        state.message =
                            'We could not confirm access. Request a fresh link; verification links can be used only once.';
                }
            } finally {
                task.finish();
            }
        },
        async reload() {
            if (!access) return;
            const credentials = access;
            const task = begin();
            if (!task) return;
            state.confirming = false;
            try {
                await read(task, credentials);
            } catch (error) {
                if (task.current()) failure(error);
            } finally {
                task.finish();
            }
        },
        async reviewCancellation() {
            if (
                !access ||
                !state.booking ||
                state.booking.status !== 'CONFIRMED' ||
                state.cancellationUncertain
            )
                return;
            const credentials = access;
            const task = begin();
            if (!task) return;
            state.confirming = false;
            try {
                const preview = await api.preview(credentials, task.signal);
                if (!task.current()) return;
                if (
                    preview.reference !== state.booking?.reference ||
                    preview.status !== state.booking.status
                )
                    throw new GuestBookingApiError(
                        0,
                        'BOOKING_CHANGED',
                        'Your booking has changed. Check its status again.',
                    );
                state.preview = preview;
                state.confirming = preview.canCancel;
                if (!preview.canCancel)
                    state.message =
                        'Online cancellation is not available under the accepted policy. Check your booking status.';
            } catch (error) {
                if (task.current()) failure(error);
            } finally {
                task.finish();
            }
        },
        keepBooking() {
            if (!state.busy) state.confirming = false;
        },
        async cancel() {
            if (
                !access ||
                !state.booking ||
                !state.confirming ||
                !state.preview?.canCancel ||
                state.cancellationUncertain
            )
                return;
            const credentials = access;
            const task = begin();
            if (!task) return;
            state.cancellationUncertain = true;
            state.confirming = false;
            try {
                const receipt = await api.cancel(credentials, task.signal);
                if (!task.current()) return;
                if (
                    !state.booking ||
                    receipt.bookingId !== credentials.bookingId ||
                    receipt.reference !== state.booking.reference
                )
                    throw new GuestBookingApiError(
                        0,
                        'INVALID_RESPONSE',
                        'We could not confirm the cancellation result.',
                    );
                state.booking = {
                    ...state.booking,
                    status: 'CANCELLED',
                    cancelledAt: receipt.cancelledAt,
                };
                state.preview = null;
                state.cancellationUncertain = false;
                state.message =
                    'Your stay has been cancelled. Cancellation does not automatically refund recorded payments.';
            } catch (error) {
                if (task.current()) {
                    failure(error);
                    if (
                        access &&
                        !(
                            error instanceof GuestBookingApiError &&
                            error.code === 'CANCELLATION_DEADLINE_PASSED'
                        )
                    )
                        state.message =
                            'We could not confirm the cancellation result. Your booking may already be cancelled. Check its status before trying again.';
                }
            } finally {
                task.finish();
            }
        },
        dispose() {
            forget();
            disposed = true;
        },
    };
}

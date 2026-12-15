export function guestReturnPath(value: unknown): string {
    if (typeof value !== 'string' || /[\r\n\t\\]/.test(value)) return '/my-reservations';
    const pathname = value.split(/[?#]/, 1)[0] ?? '';
    return /^\/(?:reserve\/(?:\d+|group)|cart|my-reservations(?:\/[\da-f-]+)?|account\/profile)$/.test(
        pathname,
    )
        ? value
        : '/my-reservations';
}

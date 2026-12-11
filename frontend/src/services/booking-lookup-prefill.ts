let draft: { reference: string; email: string } | undefined;

export function rememberBookingLookup(reference: string, email: string): void {
    draft = { reference, email };
}

export function takeBookingLookupEmail(reference: unknown): string {
    const email = draft?.reference === reference ? draft?.email : undefined;
    draft = undefined;
    return email ?? '';
}

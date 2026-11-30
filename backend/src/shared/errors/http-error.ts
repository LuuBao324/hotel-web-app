export class HttpError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
        public readonly fieldErrors?: Record<string, string[] | undefined>,
    ) {
        super(message);
        this.name = 'HttpError';
    }
}

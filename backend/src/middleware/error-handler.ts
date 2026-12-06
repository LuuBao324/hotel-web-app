import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../shared/errors/http-error.js';

export function errorHandler(
    error: unknown,
    _req: Request,
    res: Response,
    next: NextFunction,
): void {
    if (res.headersSent) {
        next(error);
        return;
    }

    const header = res.getHeader('X-Request-Id');
    const requestId = typeof header === 'string' ? header : randomUUID();

    // Body-parser errors contain request data; translate only known types, never echo their body.
    if (error instanceof Error && 'type' in error && 'status' in error) {
        if (error.type === 'entity.parse.failed' && error.status === 400) {
            error = new HttpError(400, 'INVALID_JSON', 'The request body must contain valid JSON.');
        } else if (error.type === 'entity.too.large' && error.status === 413) {
            error = new HttpError(
                413,
                'PAYLOAD_TOO_LARGE',
                'The request body exceeds the size limit.',
            );
        } else if (
            (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') &&
            error.status === 415
        ) {
            error = new HttpError(
                415,
                'UNSUPPORTED_ENCODING',
                'The request encoding is not supported.',
            );
        }
    }

    if (error instanceof HttpError) {
        res.setHeader('Cache-Control', 'no-store');
        if (error.status === 429) res.setHeader('Retry-After', '900');
        res.status(error.status).json({
            code: error.code,
            message: error.message,
            ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
            requestId,
        });
        return;
    }

    console.error('Request failed.', {
        requestId,
        errorType: error instanceof Error ? error.name : 'UnknownError',
    });

    res.status(500).json({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred. Please try again later.',
        requestId,
    });
}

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

    if (error instanceof HttpError) {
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

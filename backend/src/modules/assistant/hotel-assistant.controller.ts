import type { RequestHandler } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import type { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { assistantQuestionSchema, type createHotelAssistant } from './hotel-assistant.service.js';

export function createAssistantController(
    answer: ReturnType<typeof createHotelAssistant>,
    limit: ReturnType<typeof createPostgresRateLimiter>,
): RequestHandler {
    return async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const input = assistantQuestionSchema.safeParse(req.body);
        if (!input.success) {
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Enter a question of up to 500 characters without private details.',
            );
        }
        await limit('ip', req.ip ?? 'unknown', 6);
        await limit('global', 'requests', 40);
        res.json({ data: await answer(input.data.question) });
    };
}

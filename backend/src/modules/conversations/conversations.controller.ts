import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../shared/errors/http-error.js';
import type { createConversationService } from './conversations.service.js';
import {
    conversationCreate,
    conversationMessage,
    conversationRead,
    conversationList,
    conversationParams,
} from './conversations.schemas.js';
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
    const result = schema.safeParse(input);
    if (!result.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Use a valid conversation, cursor and message of 1–2000 characters.',
        );
    return result.data;
}
function guest(req: Request) {
    const token = req.get('Authorization')?.match(/^Bearer (hc1_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token)
        throw new HttpError(
            401,
            'CHAT_ACCESS_DENIED',
            'This chat session is unavailable. Start a new conversation.',
        );
    return { kind: 'GUEST' as const, token };
}
function staff(req: Request) {
    if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return { kind: 'STAFF' as const, staffId: req.staff.id };
}
export function createConversationController(
    service: ReturnType<typeof createConversationService>,
) {
    return {
        async create(req: Request, res: Response) {
            const body = parse(conversationCreate, req.body);
            res.status(201).json({ data: await service.create(body.displayName) });
        },
        async list(req: Request, res: Response) {
            const query = parse(conversationList, req.query);
            res.json({ data: await service.list(query.status, query.cursor) });
        },
        async guestRead(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            const { after } = parse(conversationRead, req.query);
            res.json({ data: await service.read(id, guest(req), after) });
        },
        async staffRead(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            const { after } = parse(conversationRead, req.query);
            res.json({ data: await service.read(id, staff(req), after) });
        },
        async guestSend(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            res.json({
                data: await service.send(id, guest(req), parse(conversationMessage, req.body)),
            });
        },
        async staffSend(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            res.json({
                data: await service.send(id, staff(req), parse(conversationMessage, req.body)),
            });
        },
        async guestClose(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            parse(z.object({}).strict(), req.body);
            res.json({ data: await service.close(id, guest(req)) });
        },
        async staffClose(req: Request, res: Response) {
            const { id } = parse(conversationParams, req.params);
            parse(z.object({}).strict(), req.body);
            res.json({ data: await service.close(id, staff(req)) });
        },
    };
}

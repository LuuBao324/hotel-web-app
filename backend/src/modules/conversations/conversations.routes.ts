import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { createConversationController } from './conversations.controller.js';
import { createConversationService } from './conversations.service.js';
function privateResponses(router: Router) {
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.vary('Authorization');
        next();
    });
}
export function createGuestConversationsRouter(
    database: PrismaClient,
    origin: string,
    secret: string,
) {
    const router = Router();
    privateResponses(router);
    const controller = createConversationController(createConversationService(database));
    const limit = createPostgresRateLimiter(database, secret, 'hotel-chat');
    router.post(
        '/',
        requireWebOrigin(origin),
        async (req, _res, next) => {
            await limit('create-ip', req.ip ?? 'unknown', 5);
            next();
        },
        controller.create,
    );
    router.use(async (req, _res, next) => {
        await limit(
            req.method === 'GET' ? 'read-ip' : 'write-ip',
            req.ip ?? 'unknown',
            req.method === 'GET' ? 300 : 60,
        );
        next();
    });
    router.get('/:id/messages', controller.guestRead);
    router.post('/:id/messages', requireWebOrigin(origin), controller.guestSend);
    router.post('/:id/close', requireWebOrigin(origin), controller.guestClose);
    return router;
}
export function createStaffConversationsRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
) {
    const router = Router();
    privateResponses(router);
    const controller = createConversationController(createConversationService(database));
    router.use(requireStaff(identity, ['ADMIN', 'RECEPTIONIST']));
    router.get('/', controller.list);
    router.get('/:id/messages', controller.staffRead);
    router.post('/:id/messages', requireWebOrigin(origin), controller.staffSend);
    router.post('/:id/close', requireWebOrigin(origin), controller.staffClose);
    return router;
}

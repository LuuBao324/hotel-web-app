import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createPhysicalRoomsController } from './physical-rooms.controller.js';
import { createPhysicalRoomsService } from './physical-rooms.service.js';

export function createPhysicalRoomsRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
) {
    const router = Router();
    const controller = createPhysicalRoomsController(createPhysicalRoomsService(database));
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.vary('Authorization');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN', 'RECEPTIONIST']));
    router.get('/', controller.list);
    router.get('/timeline', controller.timeline);
    router.get('/:id', controller.detail);
    router.patch('/:id/housekeeping', requireWebOrigin(origin), controller.updateHousekeeping);
    router.post(
        '/:id/cleaning-tasks/:taskId/actions',
        requireWebOrigin(origin),
        controller.applyCleaningTask,
    );
    router.post('/:id/maintenance', requireWebOrigin(origin), controller.scheduleMaintenance);
    router.post(
        '/:id/maintenance/:blockId/cancel',
        requireWebOrigin(origin),
        controller.cancelMaintenance,
    );
    router.use(requireStaff(identity, ['ADMIN']), requireWebOrigin(origin));
    router.post('/', controller.create);
    router.put('/:id', controller.update);
    return router;
}

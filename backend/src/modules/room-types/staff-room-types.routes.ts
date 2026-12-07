import { createStaffCalendarService } from './staff-calendar.service.js';
import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import { createStaffRoomTypesController } from './staff-room-types.controller.js';
import { createStaffRoomTypesService } from './staff-room-types.service.js';

export function createStaffRoomTypesRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
) {
    const router = Router();
    const controller = createStaffRoomTypesController(
        createStaffRoomTypesService(database),
        createStaffCalendarService(database),
    );
    const webOrigin = requireWebOrigin(origin);
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN']));
    router.get('/', controller.list);
    router.get('/:id', controller.detail);
    router.get('/:id/calendar', controller.calendar);
    router.put('/:id/calendar', webOrigin, controller.updateCalendar);
    router.post('/', webOrigin, controller.create);
    router.put('/:id', webOrigin, controller.update);
    router.patch('/:id/publication', webOrigin, controller.publication);
    return router;
}

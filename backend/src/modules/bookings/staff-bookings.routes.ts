import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IdentityService } from '../identity/identity.service.js';
import { requireStaff } from '../identity/identity.middleware.js';
import { createStaffBookingsController } from './staff-bookings.controller.js';
import { createStaffBookingsService } from './staff-bookings.service.js';

export function createStaffBookingsRouter(database: PrismaClient, identity: IdentityService) {
    const router = Router();
    const controller = createStaffBookingsController(createStaffBookingsService(database));
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN', 'RECEPTIONIST']));
    router.get('/', controller.list);
    router.get('/:id', controller.detail);
    return router;
}

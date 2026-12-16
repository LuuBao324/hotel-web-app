import { Router } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import { requireStaff, requireWebOrigin } from './identity.middleware.js';
import { staffEmployeesQuery } from './identity.schemas.js';
import type { IdentityService } from './identity.service.js';

export function createStaffEmployeesRouter(service: IdentityService, origin: string) {
    const router = Router();
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.vary('Authorization');
        next();
    });
    router.get('/', requireStaff(service, ['ADMIN']), async (req, res) => {
        const query = staffEmployeesQuery.safeParse(req.query);
        if (!query.success) {
            throw new HttpError(422, 'VALIDATION_ERROR', 'Choose valid employee filters.');
        }
        res.json(await service.listEmployees(query.data));
    });
    router.post(
        '/invitations',
        requireWebOrigin(origin),
        requireStaff(service, ['ADMIN']),
        async (req, res) => {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            const data = await service.inviteStaff(req.staff.id, req.body, req.ip ?? 'unknown');
            res.status(201).json({ data });
        },
    );
    return router;
}

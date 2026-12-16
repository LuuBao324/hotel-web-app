import { Router } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import { requireStaff } from './identity.middleware.js';
import { staffEmployeesQuery } from './identity.schemas.js';
import type { IdentityService } from './identity.service.js';

export function createStaffEmployeesRouter(service: IdentityService) {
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
    return router;
}

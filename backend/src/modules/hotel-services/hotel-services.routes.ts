import { Router, type Request } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { requireStaff, requireWebOrigin } from '../identity/identity.middleware.js';
import type { IdentityService } from '../identity/identity.service.js';
import {
    hotelServiceDraft,
    hotelServiceEdit,
    hotelServiceParams,
    hotelServicePublication,
    hotelServicesQuery,
} from './hotel-services.schemas.js';
import { createHotelServicesService } from './hotel-services.service.js';

function validate<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success)
        throw new HttpError(
            422,
            'VALIDATION_ERROR',
            'Check the hotel service fields.',
            z.flattenError(parsed.error).fieldErrors,
        );
    return parsed.data;
}
function staffId(req: Request) {
    if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return req.staff.id;
}

export function createHotelServicesRouter(database: PrismaClient) {
    const router = Router();
    const service = createHotelServicesService(database);
    router.get('/', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await service.listPublic(validate(hotelServicesQuery, req.query).cursor));
    });
    return router;
}

export function createStaffHotelServicesRouter(
    database: PrismaClient,
    identity: IdentityService,
    origin: string,
) {
    const router = Router();
    const service = createHotelServicesService(database);
    const webOrigin = requireWebOrigin(origin);
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.vary('Authorization');
        next();
    });
    router.use(requireStaff(identity, ['ADMIN']));
    router.get('/', async (req, res) => {
        res.json(await service.listStaff(validate(hotelServicesQuery, req.query).cursor));
    });
    router.post('/', webOrigin, async (req, res) => {
        res.status(201).json({
            data: await service.create(validate(hotelServiceDraft, req.body), staffId(req)),
        });
    });
    router.put('/:id', webOrigin, async (req, res) => {
        res.json({
            data: await service.update(
                validate(hotelServiceParams, req.params).id,
                validate(hotelServiceEdit, req.body),
                staffId(req),
            ),
        });
    });
    router.patch('/:id/publication', webOrigin, async (req, res) => {
        res.json({
            data: await service.update(
                validate(hotelServiceParams, req.params).id,
                validate(hotelServicePublication, req.body),
                staffId(req),
            ),
        });
    });
    return router;
}

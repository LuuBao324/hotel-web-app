import type { NextFunction, Request, Response } from 'express';
import type { StaffRole } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import type { IdentityService } from './identity.service.js';

export function requireStaff(service: IdentityService, roles: StaffRole[] = []) {
    return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
        const authorization = req.get('Authorization');
        const bearer = authorization?.match(/^Bearer ([A-Za-z0-9_.-]+)$/);
        if (!bearer) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        req.staff = await service.authenticate(bearer[1], roles);
        next();
    };
}

export function requireWebOrigin(origin: string) {
    return (req: Request, _res: Response, next: NextFunction): void => {
        if (req.get('Origin') !== origin) {
            throw new HttpError(403, 'ORIGIN_REJECTED', 'This request origin is not allowed.');
        }
        if (!req.is('application/json')) {
            throw new HttpError(
                415,
                'UNSUPPORTED_MEDIA_TYPE',
                'Use application/json for this request.',
            );
        }
        next();
    };
}

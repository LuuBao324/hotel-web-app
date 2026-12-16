import type { Request, Response, CookieOptions } from 'express';
import { HttpError } from '../../shared/errors/http-error.js';
import type { IdentityService } from './identity.service.js';
import { accessLifetimeSeconds } from './identity.tokens.js';
import { sessionActionSchema } from './identity.schemas.js';

const cookieName = 'hotel_staff_refresh';

function validateSessionAction(input: unknown): void {
    if (!sessionActionSchema.safeParse(input === undefined ? {} : input).success) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'Send an empty JSON object for this action.');
    }
}

function readRefresh(req: Request): string | null {
    const matches = (req.headers.cookie ?? '')
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.startsWith(`${cookieName}=`));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function createIdentityController(service: IdentityService, secure: boolean) {
    const cookieOptions: CookieOptions = {
        httpOnly: true,
        secure,
        sameSite: 'strict',
        path: '/api/v1/staff/auth',
    };

    function sendSession(
        res: Response,
        session: Awaited<ReturnType<IdentityService['login']>>,
    ): void {
        res.cookie(cookieName, session.refreshToken, {
            ...cookieOptions,
            expires: session.expiresAt,
        });
        res.status(200).json({
            data: {
                accessToken: session.accessToken,
                tokenType: 'Bearer',
                expiresIn: accessLifetimeSeconds,
                staff: session.staff,
            },
        });
    }

    return {
        async activateStaff(req: Request, res: Response): Promise<void> {
            await service.activateStaff(req.body, req.ip ?? 'unknown');
            res.status(204).end();
        },
        async requestEmailReset(req: Request, res: Response): Promise<void> {
            await service.requestEmailReset(req.body, req.ip ?? 'unknown');
            res.status(202).end();
        },
        async requestRecoveryEmailVerification(req: Request, res: Response): Promise<void> {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            validateSessionAction(req.body);
            const queued = await service.requestRecoveryEmailVerification(
                req.staff.id,
                req.ip ?? 'unknown',
            );
            res.status(queued ? 202 : 204).end();
        },
        async verifyRecoveryEmail(req: Request, res: Response): Promise<void> {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            await service.verifyRecoveryEmail(req.staff.id, req.body, req.ip ?? 'unknown');
            res.status(204).end();
        },
        async issueRecovery(req: Request, res: Response): Promise<void> {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            const data = await service.issueRecovery(req.staff.id, req.body, req.ip ?? 'unknown');
            res.status(201).json({ data });
        },
        async redeemRecovery(req: Request, res: Response): Promise<void> {
            await service.redeemRecovery(req.body, req.ip ?? 'unknown');
            res.clearCookie(cookieName, cookieOptions);
            res.status(204).end();
        },
        async changePassword(req: Request, res: Response): Promise<void> {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            await service.changePassword(req.staff.id, req.body, req.ip ?? 'unknown');
            res.clearCookie(cookieName, cookieOptions);
            res.status(204).end();
        },
        async login(req: Request, res: Response): Promise<void> {
            const input: unknown = req.body;
            sendSession(res, await service.login(input, req.ip ?? 'unknown'));
        },
        async refresh(req: Request, res: Response): Promise<void> {
            validateSessionAction(req.body);
            try {
                sendSession(res, await service.refresh(readRefresh(req), req.ip ?? 'unknown'));
            } catch (error) {
                if (error instanceof HttpError && error.status === 401)
                    res.clearCookie(cookieName, cookieOptions);
                throw error;
            }
        },
        async logout(req: Request, res: Response): Promise<void> {
            validateSessionAction(req.body);
            await service.logout(readRefresh(req), req.ip ?? 'unknown');
            res.clearCookie(cookieName, cookieOptions);
            res.status(204).end();
        },
        me(req: Request, res: Response): void {
            if (!req.staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
            res.status(200).json({ data: req.staff });
        },
    };
}

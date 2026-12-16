import { Router } from 'express';
import type { IdentityService } from './identity.service.js';
import { createIdentityController } from './identity.controller.js';
import { requireStaff, requireWebOrigin } from './identity.middleware.js';

export function createIdentityRouter(service: IdentityService, origin: string, secure: boolean) {
    const router = Router();
    const controller = createIdentityController(service, secure);
    const webOrigin = requireWebOrigin(origin);
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.post('/activations', webOrigin, controller.activateStaff);
    router.post('/login', webOrigin, controller.login);
    router.post('/refresh', webOrigin, controller.refresh);
    router.post('/logout', webOrigin, controller.logout);
    router.post(
        '/password-recovery-codes',
        webOrigin,
        requireStaff(service, ['ADMIN']),
        controller.issueRecovery,
    );
    router.post('/password-resets', webOrigin, controller.redeemRecovery);
    router.post('/password-reset-requests', webOrigin, controller.requestEmailReset);
    router.post(
        '/recovery-email/requests',
        webOrigin,
        requireStaff(service),
        controller.requestRecoveryEmailVerification,
    );
    router.post(
        '/recovery-email/verification',
        webOrigin,
        requireStaff(service),
        controller.verifyRecoveryEmail,
    );
    router.post(
        '/change-password',
        webOrigin,
        requireStaff(service, ['ADMIN']),
        controller.changePassword,
    );
    router.get('/me', requireStaff(service), controller.me);
    return router;
}

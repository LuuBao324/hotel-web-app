import type { IdentityService } from '../modules/identity/identity.service.js';

declare global {
    namespace Express {
        interface Request {
            staff?: Awaited<ReturnType<IdentityService['authenticate']>>;
        }
    }
}

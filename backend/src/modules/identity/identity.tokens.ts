import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { HttpError } from '../../shared/errors/http-error.js';

export const accessLifetimeSeconds = 300;
export const refreshLifetimeMs = 30 * 24 * 60 * 60 * 1000;

export function refreshToken(): string {
    return randomBytes(32).toString('base64url');
}

export function tokenHash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export function createAccessTokens(secret: string) {
    const key = new TextEncoder().encode(secret);
    const issuer = 'hotel-api';
    const audience = 'hotel-staff';
    async function details(token: string) {
        try {
            const { payload } = await jwtVerify(token, key, {
                algorithms: ['HS256'],
                issuer,
                audience,
                typ: 'at+jwt',
                requiredClaims: ['sub', 'iat', 'exp', 'jti'],
                maxTokenAge: `${accessLifetimeSeconds}s`,
            });
            if (
                payload.token_use !== 'staff_access' ||
                typeof payload.sub !== 'string' ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                    payload.sub,
                ) ||
                typeof payload.exp !== 'number'
            )
                throw new Error('Invalid staff subject.');
            return { staffId: payload.sub, expiresAt: payload.exp * 1000 };
        } catch {
            throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
        }
    }
    return {
        details,
        async issue(staffId: string): Promise<string> {
            return new SignJWT({ token_use: 'staff_access' })
                .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' })
                .setIssuer(issuer)
                .setAudience(audience)
                .setSubject(staffId)
                .setIssuedAt()
                .setExpirationTime(`${accessLifetimeSeconds}s`)
                .setJti(randomUUID())
                .sign(key);
        },
        async subject(token: string): Promise<string> {
            return (await details(token)).staffId;
        },
    };
}

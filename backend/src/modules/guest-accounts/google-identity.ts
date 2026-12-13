import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const publicClaims = z.object({
    sub: z.string().min(1).max(255),
    email: z.email().max(254),
    email_verified: z.literal(true),
    name: z.string().max(120).optional(),
    hd: z.string().optional(),
});

export async function verifyGoogleIdentity(
    idToken: string,
    audience: string,
    nonce: string,
    keys: JWTVerifyGetKey = googleKeys,
) {
    const { payload } = await jwtVerify(idToken, keys, {
        algorithms: ['RS256'],
        audience,
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        requiredClaims: ['exp', 'sub', 'nonce'],
    });
    const claims = publicClaims.parse(payload);
    if (
        payload.nonce !== nonce ||
        (!claims.email.toLowerCase().endsWith('@gmail.com') && !claims.hd)
    )
        throw new Error('Google identity could not be verified.');
    return claims;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { verifyGoogleIdentity } from '../../src/modules/guest-accounts/google-identity.js';

test('guest OIDC verifies provider signatures, identity claims and the initiating browser nonce', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const claims = {
        sub: 'fixture-subject',
        email: 'guest@gmail.com',
        email_verified: true,
        iss: 'https://accounts.google.com',
        aud: 'fixture-client',
        nonce: 'browser-flow',
        exp: Math.floor(Date.now() / 1000) + 60,
    };
    async function token(overrides: Record<string, unknown> = {}) {
        return new SignJWT({ ...claims, ...overrides })
            .setProtectedHeader({ alg: 'RS256' })
            .sign(privateKey);
    }
    const verify = (value: string) =>
        verifyGoogleIdentity(value, 'fixture-client', 'browser-flow', async () => publicKey);
    assert.equal((await verify(await token())).sub, claims.sub);
    assert.equal(
        (await verify(await token({ email: 'guest@example.test', hd: 'example.test' }))).hd,
        'example.test',
    );
    for (const invalid of [
        { aud: 'wrong-app' },
        { nonce: 'other-browser' },
        { iss: 'wrong-issuer' },
        { email_verified: false },
        { email: 'guest@example.test' },
        { exp: 1 },
    ])
        await assert.rejects(verify(await token(invalid)));
    const other = await generateKeyPair('RS256');
    await assert.rejects(
        verifyGoogleIdentity(
            await token(),
            'fixture-client',
            'browser-flow',
            async () => other.publicKey,
        ),
    );
});

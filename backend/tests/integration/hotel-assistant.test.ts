import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { requireWebOrigin } from '../../src/modules/identity/identity.middleware.js';
import { createAssistantController } from '../../src/modules/assistant/hotel-assistant.controller.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { HttpError } from '../../src/shared/errors/http-error.js';
import {
    assistantQuestionSchema,
    createHotelAssistant,
} from '../../src/modules/assistant/hotel-assistant.service.js';
import { addCalendarDays, getPropertyDate } from '../../src/shared/utils/stay-dates.js';

const checkIn = addCalendarDays(getPropertyDate(), 3);
const checkOut = addCalendarDays(checkIn, 2);

function provider(topic: string): typeof fetch {
    return async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.store, false);
        assert.equal(body.tools, undefined);
        return Response.json({
            output: [{ content: [{ type: 'output_text', text: JSON.stringify({ topic }) }] }],
        });
    };
}
const config = { provider: 'openai' as const, apiKey: 'test-key', model: 'test-model' };

test('assistant validates a bounded question and rejects obvious private identifiers', () => {
    for (const question of [
        '',
        'a'.repeat(501),
        'See guest@example.com',
        'Lookup H-1234567890ABCDEF',
    ]) {
        assert.equal(assistantQuestionSchema.safeParse({ question }).success, false);
    }
});
test('availability uses validated dates and the real search result shape', async () => {
    let calls = 0;
    const ask = createHotelAssistant(
        config,
        async (query) => {
            calls++;
            assert.deepEqual(query, { checkIn, checkOut, guests: 2 });
            return {
                data: [
                    {
                        roomType: { id: 1, name: 'Deluxe', description: 'Room', maxGuests: 3 },
                        availableRooms: 2,
                        roomSubtotal: 3500000,
                        nightlyRates: [],
                    },
                ],
                stay: { ...query, nights: 2, currency: 'VND' },
            };
        },
        provider('availability'),
    );
    assert.equal((await ask('Find me a room')).action, null);
    const reply = await ask(`Find a room from ${checkIn} to ${checkOut} for 2 guests`);
    assert.match(reply.answer, /Deluxe: 3,500,000 VND/);
    assert.deepEqual(reply.action, { kind: 'availability', checkIn, checkOut, guests: 2 });
    assert.equal(calls, 1);
});
test('provider output cannot create a booking or override policy', async () => {
    const search = async () => {
        throw new Error('Unexpected availability search');
    };
    const ask = createHotelAssistant(config, search, provider('cancellation'));
    assert.match((await ask('What is the cancellation policy?')).answer, /before 18:00/);
    const untrusted = createHotelAssistant(config, search, provider('create_booking'));
    await assert.rejects(untrusted('Create a booking'), { status: 503 });
});

test('HTTP rejects foreign origins and stops over-limit requests before calling the provider', async (t) => {
    const app = express();
    const origin = 'http://127.0.0.1:5173';
    let answered = 0;
    app.use(express.json());
    app.post(
        '/assistant/questions',
        requireWebOrigin(origin),
        createAssistantController(
            async () => {
                answered++;
                return { answer: 'Contact the hotel team.', action: null };
            },
            async (scope) => {
                if (scope === 'global' && answered > 0)
                    throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts.');
            },
        ),
    );
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    t.after(
        () =>
            new Promise<void>((resolve, reject) =>
                server.close((error) => (error ? reject(error) : resolve())),
            ),
    );
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const send = (question: string, requestOrigin = origin) =>
        fetch(`http://127.0.0.1:${address.port}/assistant/questions`, {
            method: 'POST',
            headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ question }),
        });
    assert.equal((await send('Help', 'https://example.com')).status, 403);
    assert.equal((await send('guest@example.com')).status, 422);
    const result = await send('Help');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), {
        data: { answer: 'Contact the hotel team.', action: null },
    });
    assert.equal((await send('Another question')).status, 429);
    assert.equal(answered, 1);
});

test('Gemini uses its own header and normalizes structured content', async () => {
    const ask = createHotelAssistant(
        { provider: 'gemini', apiKey: 'gemini-test-key', model: 'gemini-3.1-flash-lite' },
        async () => {
            throw new Error('Unexpected availability search');
        },
        async (url, init) => {
            assert.equal(
                url,
                'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
            );
            const headers = new Headers(init?.headers);
            assert.equal(headers.get('x-goog-api-key'), 'gemini-test-key');
            assert.equal(headers.has('authorization'), false);
            const request = JSON.parse(String(init?.body));
            assert.equal(request.contents[0].parts[0].text, 'Can I pay at the hotel?');
            assert.equal(request.generationConfig.responseMimeType, 'application/json');
            assert.ok(
                request.generationConfig.responseJsonSchema.properties.topic.enum.includes(
                    'payment',
                ),
            );
            return Response.json({
                candidates: [
                    {
                        content: {
                            parts: [
                                { text: 'Internal reasoning', thought: true },
                                { text: '{"topic":"payment"}' },
                            ],
                        },
                    },
                ],
            });
        },
    );
    assert.match((await ask('Can I pay at the hotel?')).answer, /pay at the hotel/);
});

test('a greeting stays with the assistant and unsupported intent requests staff', async () => {
    const noSearch = async () => {
        throw new Error('Unexpected availability search');
    };
    const greeting = createHotelAssistant(config, noSearch, async () => {
        throw new Error('Greeting should not call the provider');
    });
    assert.match((await greeting('hello')).answer, /^Hello!/);
    const support = createHotelAssistant(config, noSearch, provider('support'));
    assert.deepEqual((await support('I left an item in the lobby')).action, {
        kind: 'staff_handoff',
    });
});

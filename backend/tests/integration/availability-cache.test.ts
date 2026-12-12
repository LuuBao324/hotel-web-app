import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from 'redis';
import { createAvailabilityCache } from '../../src/modules/availability/availability.cache.js';

const query = { checkIn: '2099-09-01', checkOut: '2099-09-02', guests: 2 };
const emptyResult = (search: typeof query) => ({
    data: [],
    stay: { ...search, nights: 1, currency: 'VND' },
});

test('availability works with cache disabled', async () => {
    const cache = createAvailabilityCache();
    assert.deepEqual(await cache.search(query, async () => emptyResult(query)), emptyResult(query));
});

const redisUrl = process.env.TEST_AVAILABILITY_REDIS_URL;
test(
    'Redis shares short-lived search results and skips invalid payloads',
    { skip: !redisUrl },
    async () => {
        assert.ok(redisUrl);
        assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(redisUrl).hostname));
        const year = randomInt(3000, 10000);
        const search = { ...query, checkIn: `${year}-09-01`, checkOut: `${year}-09-02` };
        const key = `serein:availability:v1:${search.checkIn}:${search.checkOut}:${search.guests}`;
        const writer = createAvailabilityCache(redisUrl);
        const reader = createAvailabilityCache(redisUrl);
        const redis = createClient({ url: redisUrl, socket: { reconnectStrategy: false } });
        redis.on('error', () => {});
        const result = emptyResult(search);
        try {
            await redis.connect();
            await redis.set(key, '{invalid', { expiration: { type: 'EX', value: 2 } });

            let stored = false;
            for (let attempt = 0; attempt < 40 && !stored; attempt++) {
                assert.deepEqual(await writer.search(search, async () => result), result);
                stored = (await redis.get(key)) === JSON.stringify(result);
                if (!stored) await delay(25);
            }
            assert.ok(stored);
            const ttl = await redis.pTTL(key);
            assert.ok(ttl > 0 && ttl <= 10_000);

            let hit = false;
            for (let attempt = 0; attempt < 40 && !hit; attempt++) {
                let searchedDatabase = false;
                await reader.search(search, async () => {
                    searchedDatabase = true;
                    return result;
                });
                hit = !searchedDatabase;
                if (!hit) await delay(25);
            }
            assert.ok(hit);
            const differentGuests = { ...search, guests: 3 };
            assert.deepEqual(
                await reader.search(differentGuests, async () => emptyResult(differentGuests)),
                emptyResult(differentGuests),
            );

            writer.close();
            let loadedAfterClose = false;
            await writer.search(search, async () => {
                loadedAfterClose = true;
                return result;
            });
            assert.ok(loadedAfterClose);
        } finally {
            writer.close();
            reader.close();
            if (redis.isOpen) await redis.close();
        }
    },
);

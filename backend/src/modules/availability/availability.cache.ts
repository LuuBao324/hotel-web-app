import { createClient } from 'redis';
import { z } from 'zod';
import type { AvailabilityQuery } from './availability.schemas.js';
import type { searchAvailability } from './availability.service.js';

const maxAgeMs = 10_000;

const resultSchema = z.object({
    data: z.array(
        z.object({
            roomType: z.object({
                id: z.number(),
                name: z.string(),
                description: z.string(),
                maxGuests: z.number(),
            }),
            availableRooms: z.number(),
            nightlyRates: z.array(z.object({ date: z.string(), pricePerNight: z.number() })),
            roomSubtotal: z.number(),
        }),
    ),
    stay: z.object({
        checkIn: z.string(),
        checkOut: z.string(),
        guests: z.number(),
        rooms: z.number().int().min(1).max(4).optional(),
        nights: z.number(),
        currency: z.literal('VND'),
    }),
});

export function createAvailabilityCache(url?: string) {
    const client = url
        ? createClient({
              url,
              disableOfflineQueue: true,
              commandsQueueMaxLength: 256,
              commandOptions: { timeout: 50 },
              socket: {
                  connectTimeout: 1000,
                  reconnectStrategy: () => 1000 + Math.floor(Math.random() * 500),
              },
          })
        : undefined;

    if (client) {
        // Cache outages are optional. Log each outage once without operational credentials.
        let reportedError = false;
        client.on('ready', () => {
            reportedError = false;
        });
        client.on('error', () => {
            if (reportedError) return;
            reportedError = true;
            console.warn('Availability cache unavailable; using PostgreSQL.');
        });
        void client.connect().catch(() => {});
    }

    return {
        async search(query: AvailabilityQuery, load: typeof searchAvailability) {
            if (!client?.isReady) return load(query);

            const { checkIn, checkOut, guests, rooms } = query;
            const roomKey = rooms === undefined ? '' : `:rooms:${rooms}`;
            const key = `serein:availability:v1:${checkIn}:${checkOut}:${guests}${roomKey}`;
            try {
                const cached = await client.get(key);
                if (cached !== null) {
                    const result = resultSchema.safeParse(JSON.parse(cached));
                    if (result.success) return result.data;
                }
            } catch {
                // Redis timeouts or unreadable values are cache misses.
            }

            const startedAt = performance.now();
            const result = await load(query);
            const ttl = Math.floor(maxAgeMs - (performance.now() - startedAt));
            // shortcut: search can lag writes by up to 10 seconds. Booking checks live inventory.
            if (ttl > 0) {
                void client
                    .set(key, JSON.stringify(result), { expiration: { type: 'PX', value: ttl } })
                    .catch(() => {});
            }
            return result;
        },
        close() {
            if (client?.isOpen) client.destroy();
        },
    };
}

import { z } from 'zod';
import { stayDatesSchema } from '../../shared/schemas/stay.js';

const roomTypeId = z.number().int().positive().max(2147483647);

export const bookingInputSchema = stayDatesSchema
    .safeExtend({
        paymentChoice: z.enum(['HOTEL', 'ONLINE_SANDBOX']).optional(),
        guests: z.number().int().min(1).max(20),
        children: z.number().int().min(0).max(19).optional(),
        roomTypeId: roomTypeId.optional(),
        rooms: z
            .array(
                z
                    .object({
                        roomTypeId,
                        quantity: z.number().int().min(1).max(4),
                        guests: z.number().int().min(1).max(20).optional(),
                        children: z.number().int().min(0).max(19).optional(),
                    })
                    .strict(),
            )
            .min(1)
            .max(4)
            .optional(),
        guest: z
            .object({
                name: z.string().trim().min(1).max(120),
                email: z
                    .email()
                    .max(254)
                    .transform((value) => value.toLowerCase()),
                phone: z.string().trim().min(1).max(32),
            })
            .strict(),
        reviewedTotalVnd: z.string().regex(/^(0|[1-9]\d{0,13})$/),
        reviewedPolicyVersion: z.string().trim().min(1).max(100),
    })
    .strict()
    .refine(({ rooms, roomTypeId }) => (rooms === undefined) !== (roomTypeId === undefined), {
        path: ['rooms'],
        message: 'Select either one room type or a room list.',
    })
    .refine(({ rooms }) => !rooms || rooms.reduce((count, room) => count + room.quantity, 0) <= 4, {
        path: ['rooms'],
        message: 'Select at most four rooms.',
    })
    .refine(
        ({ rooms, guests }) => {
            if (!rooms?.some((room) => room.guests !== undefined)) return true;
            return (
                rooms.every((room) => room.quantity === 1 && room.guests !== undefined) &&
                rooms.reduce((sum, room) => sum + (room.guests ?? 0), 0) === guests
            );
        },
        {
            path: ['rooms'],
            message: 'Each room must have a guest count and the counts must match the party.',
        },
    )
    .refine(
        ({ children, guests, rooms }) => {
            if (children === undefined) return !rooms?.some((room) => room.children !== undefined);
            if (children >= guests) return false;
            if (!rooms) return true;
            return (
                rooms.every(
                    (room) =>
                        room.guests !== undefined &&
                        room.children !== undefined &&
                        room.children < room.guests,
                ) && rooms.reduce((sum, room) => sum + (room.children ?? 0), 0) === children
            );
        },
        {
            path: ['children'],
            message: 'Each room needs an adult and the child counts must match.',
        },
    );

export const idempotencyKeySchema = z.uuid().transform((value) => value.toLowerCase());

export type BookingInput = z.infer<typeof bookingInputSchema>;

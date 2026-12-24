import { z } from 'zod';
import { HousekeepingStatus } from '../../generated/prisma/enums.js';

const id = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().positive().max(2147483647));
export const physicalRoomParams = z.object({ id }).strict();
const maintenanceDate = z.iso.date().refine((date) => date >= '0001-01-01');
export const roomMaintenanceInput = z
    .strictObject({
        startDate: maintenanceDate,
        endDate: maintenanceDate,
        reason: z.string().trim().min(1).max(200),
    })
    .refine(({ startDate, endDate }) => startDate < endDate, {
        path: ['endDate'],
        message: 'The reopening date must be after the start date.',
    });
export const roomMaintenanceParams = physicalRoomParams.extend({ blockId: z.uuid() });
export type RoomMaintenanceInput = z.infer<typeof roomMaintenanceInput>;

export const physicalRoomQuery = z
    .object({
        cursor: id.optional(),
        limit: id.pipe(z.number().max(50)).default(30),
        state: z.enum(['ALL', 'ACTIVE', 'INACTIVE', 'CLEANING']).default('ALL'),
        roomTypeId: id.optional(),
    })
    .strict();
export const roomTimelineQuery = z
    .object({
        start: z.iso
            .date()
            .refine((date) => date >= '0001-01-01' && date <= '9999-12-24')
            .optional(),
        cursor: id.optional(),
    })
    .strict();
export const physicalRoomInput = z
    .object({
        number: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[A-Z0-9][A-Z0-9-]{0,11}$/),
        floor: z.int().min(-5).max(200),
        roomTypeId: z.int().positive().max(2147483647),
        isActive: z.boolean(),
    })
    .strict();
export const physicalRoomUpdate = physicalRoomInput
    .extend({
        expectedVersion: z.int().positive().max(2147483646),
    })
    .strict();
export const roomCleaningTaskParams = physicalRoomParams.extend({ taskId: z.uuid() });
export const roomCleaningTaskInput = z.strictObject({ action: z.enum(['CLAIM', 'COMPLETE']) });
export type RoomCleaningTaskInput = z.infer<typeof roomCleaningTaskInput>;

export const physicalRoomHousekeeping = z.strictObject({
    status: z.enum(HousekeepingStatus).exclude(['UNKNOWN']),
    expectedVersion: z.int().positive().max(2147483646),
});
export type PhysicalRoomHousekeeping = z.infer<typeof physicalRoomHousekeeping>;
export type PhysicalRoomInput = z.infer<typeof physicalRoomInput>;
export type PhysicalRoomUpdate = z.infer<typeof physicalRoomUpdate>;
export type PhysicalRoomQuery = z.infer<typeof physicalRoomQuery>;

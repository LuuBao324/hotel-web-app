import { z } from 'zod';
import { ServiceDepartment } from '../../generated/prisma/enums.js';

const numericId = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().max(2147483647));
export const hotelServiceParams = z.strictObject({ id: numericId });
export const hotelServicesQuery = z.strictObject({ cursor: numericId.optional() });
export const hotelServiceDraft = z.strictObject({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(1000),
    priceVnd: z.int().min(0).max(2147483647),
    department: z.enum(ServiceDepartment).nullable().optional(),
    dailyCapacity: z.int().min(1).max(10000).nullable().optional(),
    advanceNoticeDays: z.int().min(0).max(365).optional(),
    unit: z.enum(['PER_GUEST', 'PER_STAY']),
});
const expectedVersion = z.int().positive().max(2147483646);
export const hotelServiceEdit = hotelServiceDraft.extend({ expectedVersion });
export const hotelServicePublication = z.strictObject({
    expectedVersion,
    isPublished: z.boolean(),
});

export type HotelServiceDraft = z.infer<typeof hotelServiceDraft>;
export type HotelServiceChange =
    z.infer<typeof hotelServiceEdit> | z.infer<typeof hotelServicePublication>;

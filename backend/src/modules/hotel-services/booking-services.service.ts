import type {
    BookingServiceRequest,
    BookingServiceStatus,
    Prisma,
    PrismaClient,
    ServiceDepartment,
} from '../../generated/prisma/client.js';
import { serviceChargesVnd } from './booking-service-charges.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { addCalendarDays, getPropertyDate, toCalendarDate } from '../../shared/utils/stay-dates.js';
import { assertStaffPermissions } from '../identity/identity.permissions.js';

export interface ServiceRequestInput {
    requestId: string;
    serviceId: number;
    serviceDate: string;
    quantity: number;
    expectedUnitPriceVnd: number;
    expectedUnit: BookingServiceRequest['unit'];
}
export type ServiceWorklistFilter = BookingServiceStatus | 'OPEN' | 'ALL';
export type ServiceAction =
    | { action: 'SCHEDULE' | 'FULFILL' | 'CANCEL' | 'POST_CHARGE' }
    | { action: 'REVERSE_CHARGE'; reason: string }
    | { action: 'RESCHEDULE'; serviceDate: string; expectedScheduleVersion: number };
const resultingStatus = {
    SCHEDULE: 'SCHEDULED',
    FULFILL: 'FULFILLED',
    CANCEL: 'CANCELLED',
} as const;

function unavailable(message: string): never {
    throw new HttpError(409, 'SERVICE_REQUEST_UNAVAILABLE', message);
}
function missing(): never {
    throw new HttpError(404, 'BOOKING_NOT_FOUND', 'The reservation could not be found.');
}
function dateOnly(date: Date): string {
    return date.toISOString().slice(0, 10);
}
function toResponse(row: BookingServiceRequest) {
    return {
        id: row.id,
        serviceId: row.serviceId,
        name: row.serviceName,
        unit: row.unit,
        serviceDate: dateOnly(row.serviceDate),
        originalServiceDate: row.originalServiceDate ? dateOnly(row.originalServiceDate) : null,
        scheduleVersion: row.scheduleVersion,
        quantity: row.quantity,
        unitPriceVnd: row.unitPriceVnd,
        estimatedTotalVnd: (BigInt(row.unitPriceVnd) * BigInt(row.quantity)).toString(),
        status: row.status,
        chargedAt: row.chargedAt?.toISOString() ?? null,
        reversedAt: row.reversedAt?.toISOString() ?? null,
        reversalReason: row.reversalReason,
    };
}
async function lockBooking(
    tx: Prisma.TransactionClient,
    bookingId: string,
    staffId: string,
    adminOnly = false,
) {
    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
    assertStaffPermissions(
        await tx.staffUser.findUnique({
            where: { id: staffId },
            select: { isActive: true, role: true },
        }),
        adminOnly ? ['ADMIN'] : ['ADMIN', 'RECEPTIONIST'],
    );
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { status: true, checkIn: true, checkOut: true, guests: true, totalVnd: true },
    });
    return booking ?? missing();
}
function validateStay(booking: Awaited<ReturnType<typeof lockBooking>>, date: string) {
    if (booking.status !== 'CONFIRMED' && booking.status !== 'CHECKED_IN')
        unavailable('This reservation cannot receive or fulfill service requests.');
    if (date < dateOnly(booking.checkIn) || date > dateOnly(booking.checkOut))
        unavailable('Choose a service date within the current stay.');
}
function validateAdvanceNotice(date: string, days: number) {
    const earliestDate = addCalendarDays(getPropertyDate(), days);
    if (date < earliestDate) unavailable('This service can be booked from ' + earliestDate + '.');
}
function lockService(tx: Prisma.TransactionClient, serviceId: number) {
    // Serialize capacity claims across reservations and catalogue edits.
    return tx.$queryRaw`SELECT id FROM hotel_services WHERE id = ${serviceId} FOR NO KEY UPDATE`;
}
async function assertCapacity(
    tx: Prisma.TransactionClient,
    serviceId: number,
    serviceDate: string,
    quantity: number,
    capacity: number | null,
) {
    if (capacity === null) return;
    const { _sum } = await tx.bookingServiceRequest.aggregate({
        where: {
            serviceId,
            serviceDate: toCalendarDate(serviceDate),
            OR: [
                { status: 'FULFILLED' },
                {
                    status: { in: ['REQUESTED', 'SCHEDULED'] },
                    booking: { status: { in: ['CONFIRMED', 'CHECKED_IN'] } },
                },
            ],
        },
        _sum: { quantity: true },
    });
    if ((_sum.quantity ?? 0) + quantity > capacity)
        throw new HttpError(
            409,
            'SERVICE_CAPACITY_REACHED',
            'There are not enough service slots on this date. Choose another date or a smaller quantity.',
        );
}
function replay(row: BookingServiceRequest | null, bookingId: string, input: ServiceRequestInput) {
    if (
        !row ||
        row.bookingId !== bookingId ||
        row.serviceId !== input.serviceId ||
        dateOnly(row.originalServiceDate ?? row.serviceDate) !== input.serviceDate ||
        row.quantity !== input.quantity ||
        row.unitPriceVnd !== input.expectedUnitPriceVnd ||
        row.unit !== input.expectedUnit
    )
        throw new HttpError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'This request ID was used for different details.',
        );
    return toResponse(row);
}

export function createBookingServicesService(database: PrismaClient) {
    return {
        async worklist({
            date,
            status,
            cursor,
            department,
            reference,
        }: {
            date: string;
            status: ServiceWorklistFilter;
            cursor?: string;
            department?: ServiceDepartment | 'UNASSIGNED';
            reference?: string;
        }) {
            const requests = await database.bookingServiceRequest.findMany({
                where: {
                    serviceDate: toCalendarDate(date),
                    ...(reference ? { booking: { reference } } : {}),
                    ...(department
                        ? {
                              service: {
                                  department: department === 'UNASSIGNED' ? null : department,
                              },
                          }
                        : {}),
                    ...(cursor ? { id: { gt: cursor } } : {}),
                    ...(status === 'OPEN'
                        ? { status: { in: ['REQUESTED', 'SCHEDULED'] } }
                        : status === 'ALL'
                          ? {}
                          : { status }),
                },
                select: {
                    id: true,
                    serviceName: true,
                    service: { select: { department: true } },
                    quantity: true,
                    status: true,
                    booking: {
                        select: { reference: true, checkIn: true, checkOut: true, status: true },
                    },
                },
                orderBy: { id: 'asc' },
                take: 26,
            });
            const page = requests.slice(0, 25);
            return {
                date,
                items: page.map((row) => ({
                    id: row.id,
                    name: row.serviceName,
                    department: row.service.department,
                    quantity: row.quantity,
                    status: row.status,
                    booking: {
                        reference: row.booking.reference,
                        checkIn: dateOnly(row.booking.checkIn),
                        checkOut: dateOnly(row.booking.checkOut),
                        status: row.booking.status,
                    },
                })),
                nextCursor: requests.length > 25 ? page[24].id : null,
            };
        },
        async list(bookingId: string) {
            const booking = await database.booking.findUnique({
                where: { id: bookingId },
                select: { id: true },
            });
            if (!booking) missing();
            const rows = await database.bookingServiceRequest.findMany({
                where: { bookingId },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            });
            return rows.map(toResponse);
        },
        create(bookingId: string, input: ServiceRequestInput, staffId: string) {
            return database.$transaction(async (tx) => {
                const booking = await lockBooking(tx, bookingId, staffId);
                const existing = await tx.bookingServiceRequest.findUnique({
                    where: { id: input.requestId },
                });
                if (existing) return replay(existing, bookingId, input);
                validateStay(booking, input.serviceDate);
                await lockService(tx, input.serviceId);
                const service = await tx.hotelService.findFirst({
                    where: { id: input.serviceId, isPublished: true },
                    select: {
                        id: true,
                        name: true,
                        priceVnd: true,
                        unit: true,
                        advanceNoticeDays: true,
                        dailyCapacity: true,
                    },
                });
                if (!service) unavailable('Select a published hotel service.');
                validateAdvanceNotice(input.serviceDate, service.advanceNoticeDays);
                if (
                    service.priceVnd !== input.expectedUnitPriceVnd ||
                    service.unit !== input.expectedUnit
                )
                    unavailable(
                        'The service price changed. Reload the catalogue and review the new price.',
                    );
                const maximum = service.unit === 'PER_STAY' ? 1 : booking.guests;
                if (input.quantity > maximum)
                    unavailable('The quantity exceeds the allowed guests or stays.');
                await assertCapacity(
                    tx,
                    service.id,
                    input.serviceDate,
                    input.quantity,
                    service.dailyCapacity,
                );
                await tx.bookingServiceRequest.createMany({
                    skipDuplicates: true,
                    data: {
                        id: input.requestId,
                        bookingId,
                        serviceId: service.id,
                        serviceName: service.name,
                        unit: service.unit,
                        unitPriceVnd: service.priceVnd,
                        quantity: input.quantity,
                        serviceDate: toCalendarDate(input.serviceDate),
                        createdById: staffId,
                        updatedById: staffId,
                    },
                });
                const saved = await tx.bookingServiceRequest.findUnique({
                    where: { id: input.requestId },
                });
                return replay(saved, bookingId, input);
            });
        },
        action(bookingId: string, requestId: string, input: ServiceAction, staffId: string) {
            const { action } = input;
            return database.$transaction(async (tx) => {
                const booking = await lockBooking(
                    tx,
                    bookingId,
                    staffId,
                    action === 'REVERSE_CHARGE',
                );
                const request = await tx.bookingServiceRequest.findFirst({
                    where: { id: requestId, bookingId },
                });
                if (!request)
                    throw new HttpError(
                        404,
                        'SERVICE_REQUEST_NOT_FOUND',
                        'The service request could not be found.',
                    );
                if (action === 'RESCHEDULE') {
                    if (request.status !== 'REQUESTED' && request.status !== 'SCHEDULED')
                        unavailable('Only requested or scheduled services can be rescheduled.');
                    if (dateOnly(request.serviceDate) === input.serviceDate)
                        return toResponse(request);
                    if (request.scheduleVersion !== input.expectedScheduleVersion)
                        throw new HttpError(
                            409,
                            'SERVICE_SCHEDULE_CHANGED',
                            'This service date changed. Refresh the service list and try again.',
                        );
                    validateStay(booking, input.serviceDate);
                    await lockService(tx, request.serviceId);
                    const service = await tx.hotelService.findUniqueOrThrow({
                        where: { id: request.serviceId },
                        select: { advanceNoticeDays: true, dailyCapacity: true },
                    });
                    validateAdvanceNotice(input.serviceDate, service.advanceNoticeDays);
                    await assertCapacity(
                        tx,
                        request.serviceId,
                        input.serviceDate,
                        request.quantity,
                        service.dailyCapacity,
                    );
                    const saved = await tx.bookingServiceRequest.update({
                        where: { id: request.id },
                        data: {
                            originalServiceDate: request.originalServiceDate ?? request.serviceDate,
                            serviceDate: toCalendarDate(input.serviceDate),
                            scheduleVersion: { increment: 1 },
                            updatedById: staffId,
                        },
                    });
                    return toResponse(saved);
                }
                if (action === 'REVERSE_CHARGE') {
                    if (request.reversedAt) {
                        if (request.reversalReason !== input.reason)
                            unavailable(
                                'This charge was already reversed with a different reason.',
                            );
                        return toResponse(request);
                    }
                    if (!request.chargedAt)
                        unavailable('Only a posted service charge can be reversed.');
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const saved = await tx.bookingServiceRequest.update({
                        where: { id: request.id },
                        data: {
                            reversedAt: clock.now,
                            reversedById: staffId,
                            reversalReason: input.reason,
                        },
                    });
                    await tx.booking.update({
                        where: { id: bookingId },
                        data: { version: { increment: 1 } },
                    });
                    return toResponse(saved);
                }
                if (action === 'POST_CHARGE') {
                    if (request.reversedAt)
                        unavailable('A reversed charge cannot be posted again.');
                    if (request.chargedAt) return toResponse(request);
                    if (request.status !== 'FULFILLED' || request.unitPriceVnd === 0)
                        unavailable('Only a fulfilled service with a price can be charged.');
                    if (!['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status))
                        unavailable('This reservation cannot receive a new charge.');
                    const amount = BigInt(request.unitPriceVnd) * BigInt(request.quantity);
                    const previous = await serviceChargesVnd(tx, bookingId);
                    if (booking.totalVnd + previous + amount > 999999999999999999n)
                        unavailable('The charge exceeds the supported booking total.');
                    const [clock] = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const saved = await tx.bookingServiceRequest.update({
                        where: { id: request.id },
                        data: { chargedAt: clock.now, chargedById: staffId },
                    });
                    await tx.booking.update({
                        where: { id: bookingId },
                        data: { version: { increment: 1 } },
                    });
                    return toResponse(saved);
                }
                const status = resultingStatus[action];
                if (status === request.status) return toResponse(request);
                if (action !== 'CANCEL') validateStay(booking, dateOnly(request.serviceDate));
                if (
                    action === 'SCHEDULE' &&
                    (request.status !== 'REQUESTED' ||
                        dateOnly(request.serviceDate) < getPropertyDate())
                )
                    unavailable('Only an upcoming requested service can be scheduled.');
                if (
                    action === 'FULFILL' &&
                    (request.status !== 'SCHEDULED' ||
                        dateOnly(request.serviceDate) > getPropertyDate())
                )
                    unavailable(
                        'Only a scheduled service due today or earlier can be marked fulfilled.',
                    );
                if (
                    action === 'CANCEL' &&
                    request.status !== 'REQUESTED' &&
                    request.status !== 'SCHEDULED'
                )
                    unavailable('Only requested or scheduled services can be cancelled.');
                const saved = await tx.bookingServiceRequest.update({
                    where: { id: request.id },
                    data: { status, updatedById: staffId },
                });
                return toResponse(saved);
            });
        },
    };
}

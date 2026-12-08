import express from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { errorHandler } from './middleware/error-handler.js';
import { roomTypesRouter } from './modules/room-types/room-types.routes.js';
import { availabilityRouter } from './modules/availability/availability.routes.js';
import { prisma } from './config/database.js';
import { bookingPolicy } from './modules/bookings/booking-policy.js';
import { createBookingService } from './modules/bookings/bookings.service.js';
import { createBookingController } from './modules/bookings/bookings.controller.js';
import { createBookingRoute } from './modules/bookings/booking.routes.js';
import { env } from './config/env.js';
import { createIdentityService } from './modules/identity/identity.service.js';
import { createIdentityRouter } from './modules/identity/identity.routes.js';
import { createStaffRoomTypesRouter } from './modules/room-types/staff-room-types.routes.js';
import { createStaffBookingsRouter } from './modules/bookings/staff-bookings.routes.js';

export const app = express();

const bookingService = createBookingService(prisma, bookingPolicy, env.NOTIFICATION_CHANNEL);
const bookingController = createBookingController(bookingService);
const bookingRouter = createBookingRoute(bookingController);
const identityService = createIdentityService(prisma, env.STAFF_JWT_SECRET);

app.disable('x-powered-by');
app.use(helmet());
app.use((_req, res, next) => {
    res.setHeader('X-Request-Id', randomUUID());
    next();
});

app.use(express.json({ limit: '8kb' }));

app.use('/api/v1/room-types', roomTypesRouter);
app.use('/api/v1/availability', availabilityRouter);
app.use('/api/v1/bookings', bookingRouter);
app.use(
    '/api/v1/staff/bookings',
    createStaffBookingsRouter(prisma, identityService, env.WEB_ORIGIN, env.NOTIFICATION_CHANNEL),
);
app.use(
    '/api/v1/staff/auth',
    createIdentityRouter(identityService, env.WEB_ORIGIN, env.NODE_ENV === 'production'),
);
app.use(
    '/api/v1/staff/room-types',
    createStaffRoomTypesRouter(prisma, identityService, env.WEB_ORIGIN),
);

app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
        status: 'Ok',
        service: 'Hotel-api',
    });
});

app.use((_req, res) => {
    res.status(404).json({
        code: 'NOT_FOUND',
        message: 'The requested endpoint does not exist.',
        requestId: res.getHeader('X-Request-Id'),
    });
});

app.use(errorHandler);

import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mountFrontend } from './middleware/frontend.js';
import { createBookingThrottle } from './middleware/booking-throttle.js';
import { errorHandler } from './middleware/error-handler.js';
import {
    createHotelServicesRouter,
    createStaffHotelServicesRouter,
} from './modules/hotel-services/hotel-services.routes.js';
import { roomTypesRouter } from './modules/room-types/room-types.routes.js';
import { availabilityRouter } from './modules/availability/availability.routes.js';
import { prisma } from './config/database.js';
import { bookingPolicy } from './modules/bookings/booking-policy.js';
import { createBookingService } from './modules/bookings/bookings.service.js';
import { createBookingController } from './modules/bookings/bookings.controller.js';
import { createBookingRoute } from './modules/bookings/booking.routes.js';
import { env, hotelAssistantConfig } from './config/env.js';
import { requireWebOrigin } from './modules/identity/identity.middleware.js';
import { createPostgresRateLimiter } from './shared/postgres-rate-limit.js';
import { createAssistantController } from './modules/assistant/hotel-assistant.controller.js';
import { createHotelAssistant } from './modules/assistant/hotel-assistant.service.js';
import { searchAvailability } from './modules/availability/availability.service.js';
import { availabilityCache } from './modules/availability/availability.controller.js';
import { createIdentityService } from './modules/identity/identity.service.js';
import { createStaffRecoveryMail } from './modules/identity/identity-recovery-mail.js';
import { createIdentityRouter } from './modules/identity/identity.routes.js';
import { createStaffEmployeesRouter } from './modules/identity/staff-employees.routes.js';
import { createStaffRoomTypesRouter } from './modules/room-types/staff-room-types.routes.js';
import { createPhysicalRoomsRouter } from './modules/physical-rooms/physical-rooms.routes.js';
import { createStaffBookingsRouter } from './modules/bookings/staff-bookings.routes.js';
import { createPaymentsRouter } from './modules/payments/payments.routes.js';
import { vnpayConfig } from './config/env.js';
import { createBookingVerificationRouter } from './modules/bookings/booking-verification.routes.js';
import { createGuestBookingsRouter } from './modules/bookings/guest-bookings.routes.js';
import {
    createGuestConversationsRouter,
    createStaffConversationsRouter,
} from './modules/conversations/conversations.routes.js';

import { createGuestAccountRouter } from './modules/guest-accounts/guest-account.routes.js';

import { createBookingEmailRouter } from './modules/bookings/booking-email.routes.js';

export const app = express();

const bookingService = createBookingService(
    prisma,
    bookingPolicy,
    env.NOTIFICATION_CHANNEL,
    env.GUEST_VERIFICATION_SECRET ?? env.STAFF_JWT_SECRET,
    vnpayConfig,
);
const bookingController = createBookingController(bookingService);
const bookingRouter = createBookingRoute(
    bookingController,
    createBookingThrottle(prisma, env.STAFF_JWT_SECRET, env.BOOKING_RATE_LIMIT),
);
const identityService = createIdentityService(
    prisma,
    env.STAFF_JWT_SECRET,
    env.STAFF_RECOVERY_EMAIL_ENABLED
        ? createStaffRecoveryMail(env.NOTIFICATION_CHANNEL)
        : undefined,
);

app.disable('x-powered-by');
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(helmet());
app.use((_req, res, next) => {
    res.setHeader('X-Request-Id', randomUUID());
    next();
});

app.use(express.json({ limit: '8kb' }));

app.use('/api/v1/room-types', roomTypesRouter);
app.use('/api/v1/hotel-services', createHotelServicesRouter(prisma));
app.use(
    '/api/v1/staff/hotel-services',
    createStaffHotelServicesRouter(prisma, identityService, env.WEB_ORIGIN),
);
app.use('/api/v1/availability', availabilityRouter);
app.get('/api/v1/conversations/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
        data: { enabled: env.CHAT_ENABLED, assistantEnabled: Boolean(hotelAssistantConfig) },
    });
});
if (hotelAssistantConfig) {
    const answer = createHotelAssistant(hotelAssistantConfig, (query) =>
        availabilityCache.search(query, searchAvailability),
    );
    const limitAssistant = createPostgresRateLimiter(
        prisma,
        env.STAFF_JWT_SECRET,
        'hotel-assistant',
    );
    app.post(
        '/api/v1/assistant/questions',
        requireWebOrigin(env.WEB_ORIGIN),
        createAssistantController(answer, limitAssistant),
    );
}
if (env.CHAT_ENABLED) {
    app.use(
        '/api/v1/conversations',
        createGuestConversationsRouter(prisma, env.WEB_ORIGIN, env.STAFF_JWT_SECRET),
    );
    app.use(
        '/api/v1/staff/conversations',
        createStaffConversationsRouter(prisma, identityService, env.WEB_ORIGIN),
    );
}
app.use('/api/v1/booking-email', createBookingEmailRouter());
app.use('/api/v1/guest', createGuestAccountRouter());
app.use('/api/v1/staff/employees', createStaffEmployeesRouter(identityService, env.WEB_ORIGIN));
app.use('/api/v1/bookings', bookingRouter);
app.use(
    '/api/v1/payments',
    createPaymentsRouter(prisma, vnpayConfig, env.WEB_ORIGIN, env.NOTIFICATION_CHANNEL),
);
app.use(
    '/api/v1/staff/physical-rooms',
    createPhysicalRoomsRouter(prisma, identityService, env.WEB_ORIGIN),
);
app.get('/api/v1/bookings/access/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { enabled: env.GUEST_VERIFICATION_ENABLED } });
});
if (env.GUEST_VERIFICATION_ENABLED && env.GUEST_VERIFICATION_SECRET) {
    app.use(
        '/api/v1/bookings/access',
        createBookingVerificationRouter(
            prisma,
            env.GUEST_VERIFICATION_SECRET,
            env.WEB_ORIGIN,
            env.GUEST_VERIFICATION_CHANNEL,
        ),
    );
}
app.use(
    '/api/v1/bookings',
    createGuestBookingsRouter(
        prisma,
        env.GUEST_VERIFICATION_SECRET ?? env.STAFF_JWT_SECRET,
        env.WEB_ORIGIN,
        env.NOTIFICATION_CHANNEL,
        vnpayConfig,
        env.GUEST_VERIFICATION_ENABLED,
    ),
);
app.use(
    '/api/v1/staff/bookings',
    createStaffBookingsRouter(
        prisma,
        identityService,
        env.WEB_ORIGIN,
        bookingController.createStaffBooking,
        env.NOTIFICATION_CHANNEL,
        vnpayConfig,
    ),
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

const notFound: RequestHandler = (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({
        code: 'NOT_FOUND',
        message: 'The requested endpoint does not exist.',
        requestId: res.getHeader('X-Request-Id'),
    });
};

// Never turn missing API endpoints into an HTML success response.
app.use('/api', notFound);
if (env.SERVE_FRONTEND)
    mountFrontend(app, fileURLToPath(new URL('../../frontend/dist/', import.meta.url)));
app.use(notFound);

app.use(errorHandler);

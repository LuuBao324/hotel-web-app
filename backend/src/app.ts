import express from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { errorHandler } from './middleware/error-handler.js';
import { roomTypesRouter } from './modules/room-types/room-types.routes.js';
import { availabilityRouter } from './modules/availability/availability.routes.js';

export const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use((_req, res, next) => {
    res.setHeader('X-Request-Id', randomUUID());
    next();
});

app.use('/api/v1/room-types', roomTypesRouter);
app.use('/api/v1/availability', availabilityRouter);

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

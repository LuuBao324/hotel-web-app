import { Router } from 'express';
import { listAvailableRooms } from './availability.controller.js';

export const availabilityRouter = Router();
availabilityRouter.get('/', listAvailableRooms);

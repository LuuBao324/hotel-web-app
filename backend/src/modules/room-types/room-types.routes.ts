import { Router } from 'express';
import { listRoomTypes, showRoomType } from './room-types.controller.js';

export const roomTypesRouter = Router();

roomTypesRouter.get('/', listRoomTypes);
roomTypesRouter.get('/:id', showRoomType);

import type { RoomType } from './room';

export interface StayQuery {
    checkIn: string;
    checkOut: string;
    guests: number;
    children?: number;
}

export interface StayDetails extends StayQuery {
    nights: number;
    currency: 'VND';
}

export interface AvailableRoom {
    roomType: Omit<RoomType, 'pricePerNight'>;
    availableRooms: number;
    nightlyRates: { date: string; pricePerNight: number }[];
    roomSubtotal: number;
}

export interface AvailabilityResult {
    data: AvailableRoom[];
    stay: StayDetails;
}

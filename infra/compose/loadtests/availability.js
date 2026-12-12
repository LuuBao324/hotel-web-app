import { check } from 'k6';
import http from 'k6/http';

const hours = 60 * 60 * 1000;
const propertyClock = Date.now() + 7 * hours;
const checkIn = new Date(propertyClock + 24 * hours).toISOString().slice(0, 10);
const checkOut = new Date(propertyClock + 96 * hours).toISOString().slice(0, 10);
const availabilityUrl = `http://frontend:8080/api/v1/availability?checkIn=${checkIn}&checkOut=${checkOut}&guests=2`;
const requestOptions = { redirects: 0, timeout: '3s', tags: { name: 'room_availability' } };

export const options = {
    scenarios: {
        availability: {
            executor: 'constant-arrival-rate',
            rate: 100,
            timeUnit: '1s',
            duration: '30s',
            preAllocatedVUs: 25,
            gracefulStop: '3s',
        },
    },
    thresholds: {
        'http_req_duration{scenario:availability}': ['p(95)<200'],
        'http_req_failed{scenario:availability}': ['rate<0.01'],
        checks: ['rate>0.99'],
        dropped_iterations: ['count==0'],
    },
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

function hasRooms(response) {
    if (response.status !== 200) return false;
    try {
        const rooms = response.json('data');
        return Array.isArray(rooms) && rooms.length > 0;
    } catch {
        return false;
    }
}

export function setup() {
    if (!hasRooms(http.get(availabilityUrl, requestOptions))) {
        throw new Error('The local catalogue needs available rooms for the next three nights.');
    }
}

export default function () {
    const response = http.get(availabilityUrl, requestOptions);
    check(response, { 'availability returns rooms': hasRooms });
}

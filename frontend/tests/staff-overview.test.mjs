import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getStaffOverview, parseStaffOverview } from '../src/services/staff-overview.ts';
const fixture = () => ({
    date: '2027-01-10',
    timeZone: 'Asia/Ho_Chi_Minh',
    evaluatedAt: '2027-01-10T02:00:00.000Z',
    counts: { arrivals: 1, departures: 0, reservedRooms: 2, availableRooms: 8 },
    hasMoreArrivals: false,
    arrivals: [
        {
            id: '4f396475-b31d-4f4c-b56f-9a45ef942213',
            reference: `H-${'A'.repeat(24)}`,
            status: 'CONFIRMED',
            checkIn: '2027-01-10',
            checkOut: '2027-01-12',
            guests: 2,
            guestName: 'Fictional Arrival',
            roomNameSnapshot: 'Accepted Room',
        },
    ],
});

test('overview uses the bearer header, selected date and no persistent credential transport', async () => {
    const original = globalThis.fetch;
    try {
        let request;
        globalThis.fetch = async (url, options) => {
            request = { url, ...options };
            return Response.json({ data: fixture() });
        };
        const result = await getStaffOverview('private-access', '2027-01-10');
        assert.equal(request.url, '/api/v1/staff/bookings/overview?date=2027-01-10');
        assert.equal(request.headers.Authorization, 'Bearer private-access');
        assert.equal(request.credentials, 'omit');
        assert.equal(request.cache, 'no-store');
        assert.equal(request.referrerPolicy, 'no-referrer');
        assert.equal(result.counts.availableRooms, 8);
    } finally {
        globalThis.fetch = original;
    }
});
test('overview rejects invalid counts, calendar dates, list bounds and inconsistent day bindings', async () => {
    for (const change of [
        { date: '2027-02-30' },
        { timeZone: 'UTC' },
        { counts: { ...fixture().counts, availableRooms: -1 } },
        { counts: { ...fixture().counts, reservedRooms: 1.5 } },
        { hasMoreArrivals: true },
        { counts: { ...fixture().counts, arrivals: 0 } },
        { arrivals: [{ ...fixture().arrivals[0], checkIn: '2027-01-09' }] },
        { arrivals: [{ ...fixture().arrivals[0], status: 'CANCELLED' }] },
        { arrivals: Array(7).fill(fixture().arrivals[0]) },
    ])
        assert.throws(() => parseStaffOverview({ ...fixture(), ...change }));
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => Response.json({ data: fixture() });
        await assert.rejects(getStaffOverview('private', '2027-01-11'));
    } finally {
        globalThis.fetch = original;
    }
});
test('overview projects known fields instead of carrying extra private data into view state', () => {
    const data = fixture();
    data.guestEmail = 'private@example.test';
    data.arrivals[0].guestPhone = '+84000000000';
    const parsed = parseStaffOverview(data);
    assert.equal('guestEmail' in parsed, false);
    assert.equal('guestPhone' in parsed.arrivals[0], false);
});
test('malformed authorization responses retain their status for staff session recovery', async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response('<html>expired</html>', { status: 401 });
        await assert.rejects(getStaffOverview('expired'), { status: 401 });
        globalThis.fetch = async () => Response.json({ data: {} });
        await assert.rejects(getStaffOverview('private'), { status: 0 });
    } finally {
        globalThis.fetch = original;
    }
});

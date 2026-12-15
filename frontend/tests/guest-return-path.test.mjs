import test from 'node:test';
import assert from 'node:assert/strict';
import { guestReturnPath } from '../src/utils/guest-return-path.ts';

test('guest sign-in keeps checkout and reservation destinations and rejects unrelated URLs', () => {
    const checkout = '/reserve/group?view=checkout&checkIn=2026-12-22&rooms=2';
    const booking = '/my-reservations/d2d8006e-75dc-4ed3-92f4-b2d22713b412';
    for (const path of [checkout, booking, '/reserve/2', '/account/profile']) {
        assert.equal(guestReturnPath(path), path);
    }
    for (const path of [
        undefined,
        [checkout],
        '/staff/bookings',
        '/account/sign-in',
        '/my-reservations\n',
        '//example.test/reserve/group',
        'https://example.test/my-reservations',
        '/reserve/group/../staff',
    ]) {
        assert.equal(guestReturnPath(path), '/my-reservations');
    }
});

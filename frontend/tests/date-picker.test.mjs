import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarDateAllowed, calendarMonth, moveCalendarMonth } from '../src/utils/date-picker.ts';

test('calendar aligns weeks on Monday and handles leap days', () => {
    const dates = calendarMonth('2028-02-01');
    assert.equal(dates[0], null);
    assert.equal(dates[1], '2028-02-01');
    assert.equal(dates.at(-1), '2028-02-29');
    assert.equal(moveCalendarMonth('2028-01-31', 1), '2028-02-29');
    assert.equal(moveCalendarMonth('2026-12-25', 1), '2027-01-25');
});

test('range limit follows the calendar across months and keeps its exclusive endpoint selectable', () => {
    assert.equal(calendarDateAllowed('2026-12-19', '2026-12-20', '', 30), false);
    assert.equal(calendarDateAllowed('2027-01-19', '2026-12-20', '2026-12-20', 30), true);
    assert.equal(calendarDateAllowed('2027-01-20', '2026-12-20', '2026-12-20', 30), false);
    assert.equal(calendarDateAllowed('2026-01-01', '', '', 93), true);
});

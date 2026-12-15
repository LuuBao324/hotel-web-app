import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRoomIds, publishedRoomFacts } from '../src/utils/room-comparison.ts';

test('comparison retains at most three distinct valid room IDs in selection order', () => {
    assert.deepEqual(compareRoomIds('4,4,-1,7,9,12,2147483648'), [4, 7, 9]);
    assert.deepEqual(compareRoomIds(['1', '2']), []);
});

test('room facts use published catalogue details and leave absent fields empty', () => {
    assert.deepEqual(publishedRoomFacts('24 m² · Queen bed · City view. A writing desk.'), {
        size: '24 m²',
        beds: 'Queen bed',
        outlook: 'City view',
    });
    assert.deepEqual(publishedRoomFacts('A quiet room for two.'), {
        size: undefined,
        beds: undefined,
        outlook: undefined,
    });
});

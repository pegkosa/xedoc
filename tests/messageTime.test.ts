import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageTimeLabel } from '../src/ui/messageTime';

test('0.8.0: message times use the 24-hour clock today and the date for older days', () => {
  const now = new Date(2026, 11, 13, 20, 0).getTime();
  assert.deepEqual(messageTimeLabel(new Date(2026, 11, 13, 7, 5).getTime(), now), { text: '07:05', full: '13 Dec 2026, 07:05' });
  assert.deepEqual(messageTimeLabel(new Date(2026, 11, 13, 19, 54).getTime(), now), { text: '19:54', full: '13 Dec 2026, 19:54' });
  assert.equal(messageTimeLabel(new Date(2026, 11, 12, 23, 59).getTime(), now).text, '12 Dec');
  assert.equal(messageTimeLabel(new Date(2025, 0, 2, 9, 0).getTime(), now).text, '2 Jan 2025');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { countPassingAssertions } from './check-demo-rehearsal.mjs';

test('rehearsal verification requires a complete passing database test plan', () => {
  assert.equal(countPassingAssertions('BEGIN\r\n1..2\r\nok 1 - a\r\nok 2 - b\r\nROLLBACK\r\n'), 2);
  assert.throws(() => countPassingAssertions('BEGIN\n1..2\nok 1 - a\nROLLBACK\n'), /incomplete/);
  assert.throws(() => countPassingAssertions('1..2\nok 1 - a\nnot ok 2 - b\nROLLBACK\n'), /not ok 2/);
  assert.throws(() => countPassingAssertions('1..1\nok 1 - a\n'), /rollback/i);
});

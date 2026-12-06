import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBidNumber,
  isOutstanding,
  isValidDate,
  quoteIsLate,
  suggestedDueDate,
  validatePlug
} from '../src/domain.js';

test('supplier deadline defaults to two calendar days before bid deadline', () => {
  assert.equal(suggestedDueDate('2026-12-10'), '2026-12-08');
  assert.equal(suggestedDueDate('2026-12-10', 5), '2026-12-05');
});

test('date validation rejects impossible dates and malformed input', () => {
  assert.equal(isValidDate('2026-02-28'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('12/10/2026'), false);
});

test('promises remain outstanding; received responses do not', () => {
  assert.equal(isOutstanding('PROMISED'), true);
  assert.equal(isOutstanding('RECEIVED'), false);
  assert.equal(isOutstanding('DECLINED'), false);
});

test('late response compares the calendar date against requested deadline', () => {
  assert.equal(quoteIsLate('2026-12-09T08:30:00.000Z', '2026-12-08'), true);
  assert.equal(quoteIsLate('2026-12-08T23:59:00.000Z', '2026-12-08'), false);
});

test('bid references are generated in a unique-reference format', () => {
  assert.equal(generateBidNumber(2026, () => 0.5), 'QF-2026-I00000');
});

test('plug validation requires a named line, assumption, source and valid amount', () => {
  assert.match(validatePlug({ amount: 10, estimate_line: 'Allowance', assumption: '', source: 'Historic pricing' }).join(' '), /assumption/i);
  assert.deepEqual(validatePlug({
    amount: 1250,
    estimate_line: 'Roof allowance',
    assumption: 'Use last project rate.',
    source: 'Prior bid',
    risk_level: 'HIGH'
  }), []);
});

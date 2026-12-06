export const RESPONSE_STATUSES = [
  'NOT_SENT',
  'SENT',
  'ACKNOWLEDGED',
  'PROMISED',
  'PARTIAL',
  'RECEIVED',
  'DECLINED'
];

export const OUTSTANDING_STATUSES = [
  'NOT_SENT',
  'SENT',
  'ACKNOWLEDGED',
  'PROMISED',
  'PARTIAL'
];

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function suggestedDueDate(bidDeadline, bufferDays = 2) {
  if (!isValidDate(bidDeadline) || !Number.isInteger(bufferDays) || bufferDays < 0 || bufferDays > 30) {
    throw new TypeError('A valid bid deadline and a buffer from 0 to 30 days are required.');
  }
  const date = new Date(`${bidDeadline}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - bufferDays);
  return date.toISOString().slice(0, 10);
}

export function isOutstanding(status) {
  return OUTSTANDING_STATUSES.includes(status);
}

export function quoteIsLate(receivedAt, requestedDueDate) {
  if (!receivedAt || !isValidDate(requestedDueDate)) return false;
  const receivedDate = new Date(receivedAt);
  return !Number.isNaN(receivedDate.valueOf()) &&
    receivedDate.toISOString().slice(0, 10) > requestedDueDate;
}

export function generateBidNumber(year = new Date().getFullYear(), random = Math.random) {
  const suffix = Math.floor(random() * 36 ** 6).toString(36).toUpperCase().padStart(6, '0');
  return `QF-${year}-${suffix}`;
}

export function validatePlug(input) {
  const errors = [];
  if (input.amount === undefined || input.amount === '' || !Number.isFinite(Number(input.amount)) || Number(input.amount) < 0) {
    errors.push('Enter a valid plug amount.');
  }
  if (!input.estimate_line?.trim()) errors.push('Estimate line is required.');
  if (!input.assumption?.trim()) errors.push('Document the pricing assumption.');
  if (!input.source?.trim()) errors.push('Pricing source is required.');
  if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(input.risk_level || 'MEDIUM')) {
    errors.push('Select a valid risk level.');
  }
  return errors;
}

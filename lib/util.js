'use strict';
const IST_OFFSET_MS = 5.5 * 3600000;

class TravelError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const check = (condition, message, status) => {
  if (!condition) throw new TravelError(message, status);
};
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const istDate = (ms) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
const istTime = (date, hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function toInt(value, label, min, max) {
  const n = Number(value);
  check(value !== '' && value !== null && Number.isInteger(n) && n >= min && n <= max,
    `${label} must be a whole number from ${min} to ${max}`);
  return n;
}

function text(value, label, min, max) {
  const s = typeof value === 'string' ? value.trim() : '';
  check(s.length >= min && s.length <= max, `${label} must be ${min}-${max} characters`);
  return s;
}

module.exports = { TravelError, check, round2, istDate, istTime, addDays, isDate, toInt, text };

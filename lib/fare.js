'use strict';
const { check, round2 } = require('./util');

const CONVENIENCE_FEE = 150;
const PAY_AT_HOTEL_LIMIT = 20000;
const COUPONS = {
  MMTFLY: { kind: 'flight', label: '10% off flights, up to Rs. 1,500' },
  MMTSTAY: { kind: 'hotel', label: '15% off hotels, up to Rs. 2,000' },
  WELCOME500: { kind: 'any', label: 'Rs. 500 off on Rs. 3,000 or more' },
};

// Rows 1-2 are premium (Rs. 300, window or not); other window seats cost Rs. 200.
function seatCharge(seat) {
  const row = parseInt(seat, 10);
  if (row <= 2) return 300;
  return /[AF]$/.test(seat) ? 200 : 0;
}

// Hotel GST slab depends on the nightly tariff.
const hotelGstRate = (nightly) => (nightly <= 1000 ? 0 : nightly <= 7500 ? 0.05 : 0.18);

// Every fare component is computed here, on the server. Client amounts are never read.
function calculateBill({ type, base, extras = 0, gstRate, coupon }) {
  const subtotal = round2(base + extras);
  let discount = 0;
  const code = String(coupon || '').trim().toUpperCase();
  if (code) {
    const c = Object.hasOwn(COUPONS, code) ? COUPONS[code] : null;
    check(c, 'Invalid coupon code');
    check(c.kind === 'any' || c.kind === type, `${code} applies to ${c.kind}s only`);
    if (code === 'MMTFLY') discount = Math.min(round2(base * 0.10), 1500);
    if (code === 'MMTSTAY') discount = Math.min(round2(base * 0.15), 2000);
    if (code === 'WELCOME500') {
      check(subtotal >= 3000, 'WELCOME500 needs an amount of Rs. 3000 or more');
      discount = 500;
    }
  }
  const taxable = round2(subtotal - discount);
  const gst = round2(taxable * gstRate);
  return {
    base, seatCharges: extras, discount, coupon: code || null, gstRate, gst,
    convenienceFee: CONVENIENCE_FEE, total: round2(taxable + gst + CONVENIENCE_FEE),
  };
}

module.exports = { CONVENIENCE_FEE, PAY_AT_HOTEL_LIMIT, COUPONS, seatCharge, hotelGstRate, calculateBill };

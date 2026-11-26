'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { calculateBill, hotelGstRate, seatCharge } = require('../lib/fare');
const { createServer } = require('../server');

// Fixed virtual clock: 1 December 2026, 10:00 IST.
const START = Date.parse('2026-12-01T10:00:00+05:30');
const FAR = '6E201-2026-12-04'; // more than 48 h ahead
const NEAR = 'AI505-2026-12-01'; // 8 h 40 m ahead
const PASSWORD = 'test-pass-1';

function setup(options = {}) {
  const clock = { t: START };
  const store = new Store({ now: () => clock.t, ...options });
  return { store, clock };
}
const addUser = (store, username = 'asha') =>
  store.register({ username, email: `${username}@example.com`, mobile: '9000000000', password: PASSWORD });
const people = (n) => Array.from({ length: n }, (_, i) => ({ name: `Traveller ${'ABCDEFGHI'[i]}`, age: 30, gender: 'Other' }));
const flightOrder = (itemId = FAR, pax = 2, extra = {}) =>
  ({ type: 'flight', itemId, pax, travellers: people(pax), phone: '9000000000', payment: { mode: 'UPI', upiId: 'asha@testbank' }, ...extra });
const hotelOrder = (itemId = 'H04', extra = {}) => ({
  type: 'hotel', itemId, checkIn: '2026-12-10', checkOut: '2026-12-12', rooms: 1, guests: 2,
  guestName: 'Asha Rao', phone: '9000000000', payment: { mode: 'UPI', upiId: 'asha@testbank' }, ...extra,
});
const status = (code) => (err) => err.status === code;

test('seeds 112 flights over 7 days and 12 hotels', () => {
  const { store } = setup();
  assert.equal(store.data.flights.length, 112);
  assert.equal(store.data.hotels.length, 12);
});

test('registration validates input and rejects duplicates', () => {
  const { store } = setup();
  addUser(store);
  assert.throws(() => addUser(store), status(409));
  const base = { username: 'ravi', email: 'ravi@example.com', mobile: '9000000000', password: PASSWORD };
  for (const bad of [{ username: 'ab' }, { email: 'nope' }, { mobile: '12345' }, { password: '123' }]) {
    assert.throws(() => store.register({ ...base, ...bad }), status(400));
  }
  assert.throws(() => store.register({ ...base, username: 'constructor' }), status(409));
  assert.ok(!('password' in store.data.users.asha));
  assert.equal(store.data.users.asha.hash.length, 128);
});

test('five failed logins lock the account for 60 seconds', () => {
  const { store, clock } = setup();
  addUser(store);
  const attempt = (password) => () => store.login({ username: 'asha', password });
  for (let i = 0; i < 4; i += 1) assert.throws(attempt('wrong'), status(401));
  assert.throws(attempt('wrong'), status(429));
  assert.throws(attempt(PASSWORD), status(429));
  clock.t += 60001;
  assert.equal(attempt(PASSWORD)().username, 'asha');
});

test('flight and hotel search filter, sort and validate', () => {
  const { store } = setup();
  const q = { from: 'Bengaluru', to: 'Delhi', date: '2026-12-04' };
  assert.deepEqual(store.searchFlights(q).map((f) => f.fare), [4800, 5200]);
  assert.equal(store.searchFlights({ ...q, stops: '0' }).length, 1);
  assert.equal(store.searchFlights({ ...q, airline: 'Air India' }).length, 1);
  assert.throws(() => store.searchFlights({ ...q, to: 'Bengaluru' }), status(400));
  assert.throws(() => store.searchFlights({ ...q, date: '2026-11-01' }), status(400));
  assert.throws(() => store.searchFlights({ ...q, minPrice: '9000', maxPrice: '100' }), status(400));
  const hotels = store.searchHotels({ city: 'Goa', checkIn: '2026-12-10', checkOut: '2026-12-12', stars: '4', amenities: 'pool', sort: 'price' });
  assert.deepEqual(hotels.map((h) => h.id), ['H07', 'H08']);
});

test('seat surcharges, coupons and GST slabs', () => {
  assert.deepEqual(['1A', '2C', '10A', '10F', '10C'].map(seatCharge), [300, 300, 200, 200, 0]);
  assert.deepEqual([1000, 1001, 7500, 7501].map(hotelGstRate), [0, 0.05, 0.05, 0.18]);
  const flight = (extra) => calculateBill({ type: 'flight', base: 20000, gstRate: 0.05, ...extra });
  assert.equal(flight({ coupon: 'MMTFLY' }).discount, 1500);
  assert.equal(flight({ coupon: 'welcome500' }).discount, 500);
  assert.equal(calculateBill({ type: 'hotel', base: 20000, gstRate: 0.18, coupon: 'MMTSTAY' }).discount, 2000);
  assert.throws(() => flight({ coupon: 'MMTSTAY' }), status(400));
  assert.throws(() => flight({ coupon: 'toString' }), status(400));
  assert.throws(() => calculateBill({ type: 'flight', base: 2000, gstRate: 0.05, coupon: 'WELCOME500' }), status(400));
});

// Matches the worked amounts in the assignment report.
test('two travellers at Rs. 5,200: totals and refunds', () => {
  const { store, clock } = setup();
  addUser(store);
  assert.equal(store.quote(flightOrder(FAR, 2, { coupon: 'MMTFLY' })).total, 9978);
  const early = store.book('asha', flightOrder());
  assert.equal(early.paid, 11070);
  assert.equal(store.getFlight(FAR).seatsLeft, 178);
  assert.equal(store.cancel('asha', early.id).refund.refund, 9920);
  assert.equal(store.getFlight(FAR).seatsLeft, 180);
  assert.throws(() => store.cancel('asha', early.id), status(409));
  const late = store.book('asha', flightOrder());
  clock.t = Date.parse('2026-12-03T10:00:00+05:30'); // under 24 h to departure
  assert.equal(store.cancel('asha', late.id).refund.refund, 5720);
});

test('rejected checkouts leave inventory unchanged', () => {
  const { store } = setup();
  addUser(store);
  const before = JSON.stringify(store.data);
  const bad = [
    flightOrder(FAR, 2, { phone: '12345' }),
    flightOrder(FAR, 2, { payment: { mode: 'CARD' } }),
    flightOrder(FAR, 2, { payment: { mode: 'PAY_AT_HOTEL' } }),
    flightOrder(FAR, 2, { seats: ['1A', '1A'] }),
    flightOrder(FAR, 2, { travellers: people(1) }),
    hotelOrder('H08', { payment: { mode: 'PAY_AT_HOTEL' } }),
  ];
  for (const order of bad) assert.throws(() => store.book('asha', order), status(400));
  assert.equal(JSON.stringify(store.data), before);
});

test('chosen seats cannot be double booked and UPI IDs are masked', () => {
  const { store } = setup();
  addUser(store);
  const booking = store.book('asha', flightOrder(FAR, 2, { seats: ['1A', '10F'] }));
  assert.equal(booking.bill.seatCharges, 500);
  assert.equal(booking.payment.upiId, 'as****@testbank');
  assert.match(booking.pnr, /^[0-9A-F]{6}$/);
  assert.throws(() => store.book('asha', flightOrder(FAR, 1, { seats: ['1A'] })), status(409));
});

test('web check-in is limited to the 48 h to 1 h window', () => {
  const { store } = setup();
  addUser(store);
  const far = store.book('asha', flightOrder(FAR, 1));
  assert.throws(() => store.checkIn('asha', far.id), status(409));
  const near = store.book('asha', flightOrder(NEAR, 1));
  assert.equal(store.checkIn('asha', near.id).status, 'CHECKED_IN');
  assert.throws(() => store.cancel('asha', near.id), status(409));
});

test('hotel cancellation: free at 48 h or more, one night after', () => {
  const { store, clock } = setup();
  addUser(store);
  const first = store.book('asha', hotelOrder());
  assert.equal(store.cancel('asha', first.id).refund.charge, 0);
  const second = store.book('asha', hotelOrder());
  clock.t = Date.parse('2026-12-09T10:00:00+05:30');
  assert.equal(store.cancel('asha', second.id).refund.charge, 2800);
  assert.equal(store.getHotel('H04').roomsLeft, 15);
});

test('travellers, payment preference, wishlist and complaints', () => {
  const { store } = setup();
  addUser(store);
  addUser(store, 'ravi');
  for (const t of people(6)) store.addTraveller('asha', t);
  assert.throws(() => store.addTraveller('asha', people(7)[6]), status(409));
  assert.throws(() => store.setPaymentPref('asha', { mode: 'CARD' }), status(400));
  assert.equal(store.toggleWishlist('asha', { type: 'hotel', id: 'H01' }).wishlist.length, 1);
  assert.equal(store.toggleWishlist('asha', { type: 'hotel', id: 'H01' }).wishlist.length, 0);
  const booking = store.book('asha', hotelOrder());
  assert.throws(() => store.getBooking('ravi', booking.id), status(404));
  const complaint = { subject: 'Question', message: 'Please check this booking', bookingId: booking.id };
  assert.throws(() => store.addComplaint('ravi', complaint), status(404));
  const saved = store.addComplaint('asha', complaint);
  store.adminUpdate('admin', { action: 'resolve', id: saved.id, reply: 'Checked and confirmed' });
  assert.equal(store.complaints('asha')[0].status, 'RESOLVED');
});

test('admin: access control, airline cancellation, safe removal, account deletion', () => {
  const { store } = setup();
  addUser(store);
  assert.throws(() => store.adminOverview('asha'), status(403));
  const booking = store.book('asha', flightOrder());
  assert.throws(() => store.adminUpdate('admin', { action: 'remove', type: 'flight', id: FAR }), status(409));
  assert.throws(() => store.deleteAccount('asha', { password: PASSWORD }), status(409));
  store.adminUpdate('admin', { action: 'setFlightStatus', id: FAR, status: 'CANCELLED' });
  assert.equal(store.getBooking('asha', booking.id).refund.refund, booking.paid);
  store.adminUpdate('admin', { action: 'remove', type: 'flight', id: FAR });
  store.ensureSchedule();
  assert.throws(() => store.getFlight(FAR), status(404));
  assert.throws(() => store.deleteAccount('asha', { password: 'wrong' }), status(403));
  store.deleteAccount('asha', { password: PASSWORD });
  assert.deepEqual(store.data.bookings[0].travellers, []);
  assert.equal(store.data.bookings[0].username, null);
});

test('state survives a restart through atomic JSON persistence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tripwise-'));
  const file = path.join(dir, 'data.json');
  const { store } = setup({ file });
  addUser(store);
  store.book('asha', flightOrder());
  const reloaded = setup({ file }).store;
  assert.equal(reloaded.trips('asha').length, 1);
  assert.equal(reloaded.getFlight(FAR).seatsLeft, 178);
  assert.deepEqual(fs.readdirSync(dir), ['data.json']);
  fs.rmSync(dir, { recursive: true });
});

test('HTTP: sessions, CSRF header, limits, headers and concurrency', async (t) => {
  const { store } = setup();
  const server = createServer(store);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body, cookie = '', headers = { 'X-Requested-With': 'TripWise' }) =>
    fetch(`${base}/api/${route}`, { method: 'POST', headers: { ...headers, cookie }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(`${base}/..%2Fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/api/trips`)).status, 401);
  assert.equal((await post('login', {}, '', {})).status, 403);
  assert.equal((await post('login', '{bad')).status, 400);
  assert.equal((await post('login', 'x'.repeat(200 * 1024))).status, 413);

  const cookies = [];
  for (let i = 0; i < 20; i += 1) {
    const res = await post('register', { username: `user${i}`, email: `u${i}@example.com`, mobile: '9000000000', password: PASSWORD });
    const header = res.headers.get('set-cookie');
    assert.match(header, /HttpOnly; SameSite=Strict/);
    cookies.push(header.split(';')[0]);
  }
  assert.equal((await fetch(`${base}/api/admin`, { headers: { cookie: cookies[0] } })).status, 403);

  // 20 buyers race for the last 5 seats.
  const flight = store.data.flights.find((f) => f.id === FAR);
  flight.taken = store._autoSeats([], 175);
  const results = await Promise.all(cookies.map((c) => post('book', flightOrder(FAR, 1), c)));
  const codes = results.map((r) => r.status);
  assert.equal(codes.filter((c) => c === 200).length, 5);
  assert.equal(codes.filter((c) => c === 409).length, 15);
  assert.equal(new Set(flight.taken).size, 180);

  assert.equal((await post('logout', {}, cookies[0])).status, 200);
  assert.equal((await fetch(`${base}/api/trips`, { headers: { cookie: cookies[0] } })).status, 401);
});

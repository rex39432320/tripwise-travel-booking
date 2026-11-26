'use strict';
// All domain rules live here. Methods are synchronous, so on Node's single thread
// a booking's availability check and reservation can never interleave with another.
// Every method validates first and mutates last: a rejected request changes nothing.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { CITIES, SEAT_CAPACITY, SCHEDULE, HOTELS } = require('./seed');
const fare = require('./fare');
const { TravelError, check, round2, istDate, istTime, addDays, isDate, toInt, text } = require('./util');

const HOUR = 3600000;
const SEAT_RE = /^([1-9]|[12]\d|30)[A-F]$/;
const UPI_RE = /^[\w.-]{2,}@[A-Za-z]{2,}$/;
const BANKS = ['State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Canara Bank'];
const AMENITIES = ['wifi', 'breakfast', 'pool', 'parking', 'gym', 'spa'];
const ACTIVE = ['CONFIRMED', 'CHECKED_IN'];

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

class Store {
  constructor({ file = null, now = Date.now, adminPassword = 'admin123' } = {}) {
    this.file = file;
    this.now = now;
    this.attempts = new Map();
    this.data = this._load() || this._fresh(adminPassword);
    this.ensureSchedule();
  }

  _load() {
    if (!this.file || !fs.existsSync(this.file)) return null;
    return JSON.parse(fs.readFileSync(this.file, 'utf8'));
  }

  _fresh(adminPassword) {
    const admin = {
      username: 'admin', email: 'admin@tripwise.example', mobile: '0000000000', role: 'admin',
      ...hashPassword(adminPassword), travellers: [], paymentPref: null, wishlist: [],
    };
    const hotels = HOTELS.map(([id, name, city, stars, rating, pricePerNight, roomsLeft, amenities]) =>
      ({ id, name, city, stars, rating, pricePerNight, roomsLeft, amenities }));
    return { users: { admin }, flights: [], hotels, bookings: [], complaints: [], seededDays: [], seq: 1000 };
  }

  // Keeps a rolling 7-day schedule. IDs are derived from date + flight code, so share links are stable.
  ensureSchedule() {
    const today = istDate(this.now());
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(today, i);
      if (this.data.seededDays.includes(date)) continue;
      for (const [code, airline, from, to, time, duration, stops, price] of SCHEDULE) {
        this.data.flights.push({
          id: `${code}-${date}`, code, airline, from, to, date, time, duration, stops,
          fare: price, status: 'ON_TIME', taken: [],
        });
      }
      this.data.seededDays.push(date);
    }
  }

  // Atomic persistence: write a temporary file, then rename over the old one.
  save() {
    if (!this.file) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  user(username) {
    const u = Object.hasOwn(this.data.users, username) ? this.data.users[username] : null;
    check(u, 'Please sign in', 401);
    return u;
  }

  profile(username) {
    const { salt, hash, ...rest } = this.user(username);
    return rest;
  }

  register({ username, email, mobile, password } = {}) {
    check(typeof username === 'string' && /^\w{3,20}$/.test(username),
      'Username must be 3-20 letters, numbers or underscores');
    check(typeof email === 'string' && email.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      'Enter a valid email address');
    check(typeof mobile === 'string' && /^\d{10}$/.test(mobile), 'Mobile number must be 10 digits');
    check(typeof password === 'string' && password.length >= 6 && password.length <= 100,
      'Password must be at least 6 characters');
    const key = username.toLowerCase();
    // Rejects names such as "constructor" that would collide with object internals.
    check(!(key in Object.prototype) && key !== '__proto__', 'That username is not available', 409);
    check(!Object.hasOwn(this.data.users, key), 'Username is already taken', 409);
    this.data.users[key] = {
      username: key, email, mobile, role: 'customer', ...hashPassword(password),
      travellers: [], paymentPref: null, wishlist: [],
    };
    this.save();
    return this.profile(key);
  }

  _passwordMatches(u, password) {
    const given = Buffer.from(hashPassword(String(password ?? ''), u.salt).hash, 'hex');
    return crypto.timingSafeEqual(given, Buffer.from(u.hash, 'hex'));
  }

  // Five consecutive failures lock the account name for 60 seconds.
  login({ username, password } = {}) {
    const key = String(username ?? '').toLowerCase().slice(0, 20);
    const entry = this.attempts.get(key) || { count: 0, until: 0 };
    check(this.now() >= entry.until, 'Too many failed attempts. Try again in a minute.', 429);
    const u = Object.hasOwn(this.data.users, key) ? this.data.users[key] : null;
    if (!u || !this._passwordMatches(u, password)) {
      entry.count += 1;
      if (entry.count >= 5) {
        this.attempts.set(key, { count: 0, until: this.now() + 60000 });
        throw new TravelError('Too many failed attempts. Try again in a minute.', 429);
      }
      this.attempts.set(key, entry);
      throw new TravelError('Wrong username or password', 401);
    }
    this.attempts.delete(key);
    return this.profile(key);
  }

  _flightView(f) {
    const { taken, ...rest } = f;
    return { ...rest, seatsLeft: SEAT_CAPACITY - taken.length, departsAt: istTime(f.date, f.time) };
  }

  _flight(id) {
    const f = this.data.flights.find((x) => x.id === id);
    check(f, 'Flight not found', 404);
    return f;
  }

  _hotel(id) {
    const h = this.data.hotels.find((x) => x.id === id);
    check(h, 'Hotel not found', 404);
    return h;
  }

  getFlight(id) {
    const f = this._flight(id);
    return { ...this._flightView(f), taken: f.taken };
  }

  getHotel(id) {
    return this._hotel(id);
  }

  _priceRange(q) {
    const min = q.minPrice ? toInt(q.minPrice, 'Minimum price', 0, 1000000) : 0;
    const max = q.maxPrice ? toInt(q.maxPrice, 'Maximum price', 0, 1000000) : Infinity;
    check(min <= max, 'Minimum price cannot exceed maximum price');
    return [min, max];
  }

  searchFlights(q = {}) {
    this.ensureSchedule();
    check(CITIES.includes(q.from) && CITIES.includes(q.to), 'Choose a valid origin and destination');
    check(q.from !== q.to, 'Origin and destination must differ');
    check(isDate(q.date) && q.date >= istDate(this.now()), 'Choose a travel date from today onwards');
    const pax = toInt(q.travellers || 1, 'Travellers', 1, 9);
    const [min, max] = this._priceRange(q);
    const windows = { morning: [0, 12], afternoon: [12, 17], evening: [17, 24] };
    check(!q.window || Object.hasOwn(windows, q.window), 'Invalid departure window');
    const [lo, hi] = windows[q.window] || [0, 24];
    const sorters = {
      price: (a, b) => a.fare - b.fare,
      departure: (a, b) => a.time.localeCompare(b.time),
      duration: (a, b) => a.duration - b.duration,
    };
    return this.data.flights
      .filter((f) => f.from === q.from && f.to === q.to && f.date === q.date
        && (!q.airline || f.airline === q.airline)
        && (q.stops === undefined || q.stops === '' || f.stops === Number(q.stops))
        && f.fare >= min && f.fare <= max
        && Number(f.time.slice(0, 2)) >= lo && Number(f.time.slice(0, 2)) < hi
        && f.status !== 'CANCELLED' && SEAT_CAPACITY - f.taken.length >= pax
        && istTime(f.date, f.time) > this.now())
      .sort(Object.hasOwn(sorters, q.sort) ? sorters[q.sort] : sorters.price)
      .map((f) => this._flightView(f));
  }

  _stay({ checkIn, checkOut, rooms, guests }) {
    check(isDate(checkIn) && checkIn >= istDate(this.now()), 'Check-in must be today or later');
    check(isDate(checkOut) && checkOut > checkIn, 'Check-out must be after check-in');
    const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400000);
    check(nights <= 30, 'A stay can be at most 30 nights');
    const r = toInt(rooms || 1, 'Rooms', 1, 5);
    const g = toInt(guests || 1, 'Guests', 1, 15);
    check(g <= r * 3, 'Each room takes up to 3 guests');
    return { checkIn, checkOut, nights, rooms: r, guests: g };
  }

  searchHotels(q = {}) {
    check(CITIES.includes(q.city), 'Choose a valid city');
    const stay = this._stay(q);
    const [min, max] = this._priceRange(q);
    const stars = q.stars ? toInt(q.stars, 'Star rating', 1, 5) : 0;
    const wanted = String(q.amenities || '').split(',').filter(Boolean);
    return this.data.hotels
      .filter((h) => h.city === q.city && h.roomsLeft >= stay.rooms && h.stars >= stars
        && h.pricePerNight >= min && h.pricePerNight <= max
        && wanted.every((a) => h.amenities.includes(a)))
      .sort(q.sort === 'price' ? (a, b) => a.pricePerNight - b.pricePerNight : (a, b) => b.rating - a.rating);
  }

  // ---- Profile ----
  addTraveller(username, { name, age, gender } = {}) {
    const u = this.user(username);
    check(u.travellers.length < 6, 'You can save up to 6 travellers', 409);
    const t = this._traveller({ name, age, gender });
    check(!u.travellers.some((x) => x.name.toLowerCase() === t.name.toLowerCase()), 'Traveller already saved', 409);
    u.travellers.push(t);
    this.save();
    return this.profile(username);
  }

  _traveller(p) {
    const name = text(p?.name, 'Traveller name', 2, 50);
    check(/^[\p{L} .'-]+$/u.test(name), 'Traveller name has invalid characters');
    check(['Female', 'Male', 'Other'].includes(p.gender), 'Choose a gender');
    return { name, age: toInt(p.age, 'Age', 1, 120), gender: p.gender };
  }

  removeTraveller(username, { name } = {}) {
    const u = this.user(username);
    u.travellers = u.travellers.filter((t) => t.name !== name);
    this.save();
    return this.profile(username);
  }

  _payment({ mode, upiId, bank } = {}) {
    if (mode === 'UPI') {
      check(typeof upiId === 'string' && upiId.length <= 60 && UPI_RE.test(upiId), 'Enter a valid UPI ID, like name@bank');
      return { mode, upiId };
    }
    if (mode === 'NETBANKING') {
      check(BANKS.includes(bank), 'Choose a bank');
      return { mode, bank };
    }
    throw new TravelError('Only UPI and Net Banking are supported. Card details are never accepted.');
  }

  setPaymentPref(username, body) {
    const u = this.user(username);
    u.paymentPref = this._payment(body);
    this.save();
    return this.profile(username);
  }

  toggleWishlist(username, { type, id } = {}) {
    const u = this.user(username);
    check(type === 'flight' || type === 'hotel', 'Invalid item type');
    if (type === 'flight') this._flight(id); else this._hotel(id);
    const key = `${type}:${id}`;
    u.wishlist = u.wishlist.includes(key) ? u.wishlist.filter((k) => k !== key) : [...u.wishlist, key];
    this.save();
    return this.profile(username);
  }

  wishlist(username) {
    return this.user(username).wishlist.map((key) => {
      const [type, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      const list = type === 'flight' ? this.data.flights : this.data.hotels;
      const item = list.find((x) => x.id === id);
      return item && { type, item: type === 'flight' ? this._flightView(item) : item };
    }).filter(Boolean);
  }

  // ---- Booking ----
  _prepare(opts = {}) {
    const { type, itemId, coupon } = opts;
    if (type === 'flight') {
      const f = this._flight(itemId);
      check(f.status !== 'CANCELLED', 'This flight has been cancelled', 409);
      check(istTime(f.date, f.time) > this.now() + HOUR, 'Booking has closed for this flight', 409);
      const pax = toInt(opts.pax, 'Travellers', 1, 9);
      const seats = opts.seats || [];
      check(Array.isArray(seats) && seats.every((s) => typeof s === 'string' && SEAT_RE.test(s)), 'Invalid seat selection');
      check(seats.length === 0 || (seats.length === pax && new Set(seats).size === pax),
        `Select exactly ${pax} different seats, or none`);
      check(SEAT_CAPACITY - f.taken.length >= pax, 'Not enough seats left', 409);
      check(seats.every((s) => !f.taken.includes(s)), 'A selected seat is already booked', 409);
      const extras = seats.reduce((sum, s) => sum + fare.seatCharge(s), 0);
      const bill = fare.calculateBill({ type, base: f.fare * pax, extras, gstRate: 0.05, coupon });
      return { type, item: f, pax, seats, bill };
    }
    check(type === 'hotel', 'Invalid booking type');
    const h = this._hotel(itemId);
    const stay = this._stay(opts);
    check(h.roomsLeft >= stay.rooms, 'Not enough rooms left', 409);
    const base = h.pricePerNight * stay.nights * stay.rooms;
    const bill = fare.calculateBill({ type, base, gstRate: fare.hotelGstRate(h.pricePerNight), coupon });
    return { type, item: h, stay, bill };
  }

  quote(opts) {
    return this._prepare(opts).bill;
  }

  // Free seats chosen automatically never carry a surcharge.
  _autoSeats(taken, count) {
    const all = [];
    for (let row = 1; row <= 30; row += 1) for (const col of 'ABCDEF') all.push(`${row}${col}`);
    return all.filter((s) => !taken.includes(s))
      .sort((a, b) => (fare.seatCharge(a) > 0) - (fare.seatCharge(b) > 0))
      .slice(0, count);
  }

  book(username, opts = {}) {
    this.user(username);
    const p = this._prepare(opts);
    check(typeof opts.phone === 'string' && /^\d{10}$/.test(opts.phone), 'Contact number must be 10 digits');
    let travellers = [];
    if (p.type === 'flight') {
      check(Array.isArray(opts.travellers) && opts.travellers.length === p.pax, `Enter details for all ${p.pax} travellers`);
      travellers = opts.travellers.map((t) => this._traveller(t));
    } else {
      travellers = [{ name: text(opts.guestName, 'Lead guest name', 2, 50) }];
    }
    let payment;
    if (opts.payment?.mode === 'PAY_AT_HOTEL') {
      check(p.type === 'hotel', 'Pay at Hotel is only for hotels');
      check(p.bill.total <= fare.PAY_AT_HOTEL_LIMIT, 'Pay at Hotel is allowed only up to Rs. 20,000');
      payment = { mode: 'PAY_AT_HOTEL' };
    } else {
      payment = this._payment(opts.payment);
      // Only a masked UPI ID is kept on the booking and e-ticket.
      if (payment.upiId) payment.upiId = payment.upiId.replace(/^(.{2}).*(@.*)$/, '$1****$2');
    }

    this.data.seq += 1;
    const booking = {
      id: `TW${this.data.seq}`, username, type: p.type, itemId: p.item.id, status: 'CONFIRMED',
      createdAt: this.now(), history: [{ status: 'CONFIRMED', at: this.now() }],
      bill: p.bill, paid: payment.mode === 'PAY_AT_HOTEL' ? 0 : p.bill.total,
      payment, phone: opts.phone, travellers,
    };
    if (p.type === 'flight') {
      const seats = p.seats.length ? p.seats : this._autoSeats(p.item.taken, p.pax);
      p.item.taken.push(...seats);
      const { code, airline, from, to, date, time } = p.item;
      Object.assign(booking, {
        pax: p.pax, seats, pnr: crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase(),
        title: `${airline} ${code}: ${from} to ${to}`, from, to, date, time,
      });
    } else {
      p.item.roomsLeft -= p.stay.rooms;
      Object.assign(booking, p.stay, { title: `${p.item.name}, ${p.item.city}`, city: p.item.city });
    }
    this.data.bookings.push(booking);
    this.save();
    return this._bookingView(booking);
  }

  _start(b) {
    return b.type === 'flight' ? istTime(b.date, b.time) : istTime(b.checkIn, '14:00');
  }

  _canCheckIn(b) {
    const hrs = (this._start(b) - this.now()) / HOUR;
    return b.type === 'flight' && b.status === 'CONFIRMED' && hrs <= 48 && hrs >= 1;
  }

  _bookingView(b) {
    const flight = b.type === 'flight' ? this.data.flights.find((f) => f.id === b.itemId) : null;
    let preview = null;
    if (b.status === 'CONFIRMED') {
      try { preview = this._refund(b); } catch { preview = null; }
    }
    return {
      ...b, flightStatus: flight ? flight.status : null, canCheckIn: this._canCheckIn(b), refundPreview: preview,
    };
  }

  _ownBooking(username, id) {
    const b = this.data.bookings.find((x) => x.id === id && x.username === username);
    check(b, 'Booking not found', 404);
    return b;
  }

  getBooking(username, id) {
    return this._bookingView(this._ownBooking(username, id));
  }

  trips(username) {
    return this.data.bookings.filter((b) => b.username === username).reverse().map((b) => this._bookingView(b));
  }

  _setStatus(b, status) {
    b.status = status;
    b.history.push({ status, at: this.now() });
  }

  checkIn(username, id) {
    const b = this._ownBooking(username, id);
    check(this._canCheckIn(b), 'Web check-in is open from 48 hours to 1 hour before departure', 409);
    this._setStatus(b, 'CHECKED_IN');
    this.save();
    return this._bookingView(b);
  }

  _refund(b) {
    check(b.status !== 'CANCELLED', 'Booking already cancelled', 409);
    check(b.status !== 'COMPLETED', 'A completed trip cannot be cancelled', 409);
    check(b.status !== 'CHECKED_IN', 'A checked-in booking cannot be cancelled', 409);
    const hrs = (this._start(b) - this.now()) / HOUR;
    let charge;
    if (b.type === 'flight') {
      check(hrs >= 2, 'Cancellation closes 2 hours before departure', 409);
      charge = hrs >= 24 ? 500 * b.pax : round2(b.bill.base * 0.5);
    } else {
      check(hrs >= 0, 'The stay has already started', 409);
      charge = hrs >= 48 ? 0 : round2(b.bill.base / b.nights); // one room-night across booked rooms
    }
    if (b.paid === 0) return { charge: 0, refund: 0, note: 'Nothing was paid (Pay at Hotel)' };
    const refund = round2(Math.max(0, b.paid - fare.CONVENIENCE_FEE - charge));
    const late = hrs < (b.type === 'flight' ? 24 : 48);
    return { charge, refund, note: late ? 'Late cancellation' : 'Standard cancellation' };
  }

  _release(b) {
    if (b.type === 'flight') {
      const f = this.data.flights.find((x) => x.id === b.itemId);
      if (f) f.taken = f.taken.filter((s) => !b.seats.includes(s));
    } else {
      const h = this.data.hotels.find((x) => x.id === b.itemId);
      if (h) h.roomsLeft += b.rooms;
    }
  }

  cancel(username, id) {
    const b = this._ownBooking(username, id);
    const result = this._refund(b);
    this._release(b);
    this._setStatus(b, 'CANCELLED');
    b.refund = result;
    this.save();
    return this._bookingView(b);
  }

  // ---- Support ----
  addComplaint(username, { subject, message, bookingId } = {}) {
    this.user(username);
    const s = text(subject, 'Subject', 3, 100);
    const m = text(message, 'Message', 10, 1000);
    if (bookingId) this._ownBooking(username, bookingId);
    this.data.seq += 1;
    const c = {
      id: `C${this.data.seq}`, username, subject: s, message: m, bookingId: bookingId || null,
      status: 'OPEN', reply: null, createdAt: this.now(),
    };
    this.data.complaints.push(c);
    this.save();
    return c;
  }

  complaints(username) {
    return this.data.complaints.filter((c) => c.username === username).reverse();
  }

  // Past bookings stay for records, with every personal detail removed.
  deleteAccount(username, { password } = {}) {
    const u = this.user(username);
    check(u.role !== 'admin', 'The administrator account cannot be deleted', 403);
    check(this._passwordMatches(u, password), 'Wrong password', 403);
    const upcoming = this.data.bookings.some((b) => b.username === username && ACTIVE.includes(b.status));
    check(!upcoming, 'Cancel or complete your upcoming trips first', 409);
    for (const b of this.data.bookings.filter((x) => x.username === username)) {
      Object.assign(b, { username: null, phone: null, travellers: [], payment: { mode: b.payment.mode } });
    }
    this.data.complaints = this.data.complaints.filter((c) => c.username !== username);
    delete this.data.users[username];
    this.save();
  }

  // ---- Administration ----
  _admin(username) {
    check(this.user(username).role === 'admin', 'Administrator access only', 403);
  }

  adminOverview(username) {
    this._admin(username);
    this.ensureSchedule();
    const today = istDate(this.now());
    return {
      flights: this.data.flights.filter((f) => f.date >= today).map((f) => this._flightView(f))
        .sort((a, b) => a.departsAt - b.departsAt),
      hotels: this.data.hotels,
      bookings: this.data.bookings.filter((b) => ACTIVE.includes(b.status)),
      complaints: [...this.data.complaints].reverse(),
    };
  }

  adminUpdate(username, op = {}) {
    this._admin(username);
    const handler = {
      addFlight: () => this._addFlight(op),
      addHotel: () => this._addHotel(op),
      setFare: () => { const f = this._flight(op.id); f.fare = toInt(op.fare, 'Fare', 500, 100000); },
      setHotel: () => {
        const h = this._hotel(op.id);
        const price = toInt(op.pricePerNight, 'Nightly tariff', 200, 100000);
        const rooms = toInt(op.roomsLeft, 'Rooms', 0, 500);
        Object.assign(h, { pricePerNight: price, roomsLeft: rooms });
      },
      setFlightStatus: () => this._setFlightStatus(op),
      remove: () => this._remove(op),
      complete: () => this._complete(op),
      resolve: () => {
        const c = this.data.complaints.find((x) => x.id === op.id);
        check(c, 'Complaint not found', 404);
        Object.assign(c, { reply: text(op.reply, 'Reply', 3, 1000), status: 'RESOLVED' });
      },
    };
    check(Object.hasOwn(handler, op.action), 'Unknown admin action');
    handler[op.action]();
    this.save();
    return this.adminOverview(username);
  }

  _addFlight(op) {
    const code = text(op.code, 'Flight number', 3, 8).toUpperCase();
    check(/^[A-Z0-9]+$/.test(code), 'Flight number must be letters and digits');
    const airline = text(op.airline, 'Airline', 2, 40);
    check(CITIES.includes(op.from) && CITIES.includes(op.to) && op.from !== op.to, 'Choose two different cities');
    check(isDate(op.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(op.time), 'Enter a valid date and time');
    check(istTime(op.date, op.time) > this.now(), 'Departure must be in the future');
    const id = `${code}-${op.date}`;
    check(!this.data.flights.some((f) => f.id === id), 'That flight already exists on this date', 409);
    this.data.flights.push({
      id, code, airline, from: op.from, to: op.to, date: op.date, time: op.time,
      duration: toInt(op.duration, 'Duration', 30, 1440), stops: toInt(op.stops || 0, 'Stops', 0, 3),
      fare: toInt(op.fare, 'Fare', 500, 100000), status: 'ON_TIME', taken: [],
    });
  }

  _addHotel(op) {
    const name = text(op.name, 'Hotel name', 3, 60);
    check(CITIES.includes(op.city), 'Choose a valid city');
    check(!this.data.hotels.some((h) => h.city === op.city && h.name.toLowerCase() === name.toLowerCase()),
      'That hotel already exists', 409);
    const amenities = String(op.amenities || '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
    check(amenities.every((a) => AMENITIES.includes(a)), `Amenities must be from: ${AMENITIES.join(', ')}`);
    const hotel = {
      name, city: op.city, stars: toInt(op.stars, 'Stars', 1, 5), rating: 4,
      pricePerNight: toInt(op.pricePerNight, 'Nightly tariff', 200, 100000),
      roomsLeft: toInt(op.roomsLeft, 'Rooms', 0, 500), amenities,
    };
    this.data.seq += 1;
    this.data.hotels.push({ id: `H${this.data.seq}`, ...hotel });
  }

  // An airline cancellation refunds everything paid, including the convenience fee.
  _setFlightStatus({ id, status }) {
    const f = this._flight(id);
    check(['ON_TIME', 'DELAYED', 'CANCELLED'].includes(status), 'Invalid flight status');
    check(f.status !== 'CANCELLED', 'A cancelled flight cannot be changed', 409);
    f.status = status;
    if (status !== 'CANCELLED') return;
    for (const b of this.data.bookings.filter((x) => x.itemId === id && ACTIVE.includes(x.status))) {
      this._release(b);
      this._setStatus(b, 'CANCELLED');
      b.refund = { charge: 0, refund: b.paid, note: 'Flight cancelled by airline: full refund' };
    }
  }

  _remove({ type, id }) {
    check(type === 'flight' || type === 'hotel', 'Invalid item type');
    if (type === 'flight') this._flight(id); else this._hotel(id);
    check(!this.data.bookings.some((b) => b.itemId === id && ACTIVE.includes(b.status)),
      'Cannot remove a listing with active bookings', 409);
    const key = type === 'flight' ? 'flights' : 'hotels';
    this.data[key] = this.data[key].filter((x) => x.id !== id);
  }

  _complete({ id }) {
    const b = this.data.bookings.find((x) => x.id === id);
    check(b, 'Booking not found', 404);
    const ready = b.type === 'flight' ? b.status === 'CHECKED_IN' : b.status === 'CONFIRMED';
    check(ready, b.type === 'flight' ? 'Only checked-in flights can be completed' : 'This booking is not active', 409);
    if (b.type === 'hotel') this._release(b);
    this._setStatus(b, 'COMPLETED');
  }
}

module.exports = { Store, BANKS, AMENITIES, SEAT_CAPACITY };

'use strict';
const crypto = require('node:crypto');
const { BANKS, AMENITIES } = require('./store');
const { CITIES } = require('./seed');
const { COUPONS, seatCharge } = require('./fare');
const { TravelError, check } = require('./util');

const BODY_LIMIT = 100 * 1024;
const SESSION_MS = 2 * 3600000;
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

const tooLarge = () => new TravelError('Request body is too large', 413);

async function readBody(req) {
  check(Number(req.headers['content-length'] || 0) <= BODY_LIMIT, 'Request body is too large', 413);
  let raw;
  // Vercel's Node runtime parses the body itself and exposes it as req.body.
  let parsed;
  try { parsed = req.body; } catch { throw new TravelError('Malformed JSON'); }
  if (parsed !== undefined) {
    raw = typeof parsed === 'string' || Buffer.isBuffer(parsed) ? String(parsed) : JSON.stringify(parsed);
    if (Buffer.byteLength(raw) > BODY_LIMIT) throw tooLarge();
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= BODY_LIMIT) chunks.push(chunk); // keep draining so the 413 can be delivered
    }
    if (size > BODY_LIMIT) throw tooLarge();
    raw = Buffer.concat(chunks).toString();
  }
  if (!raw) return {};
  let body;
  try { body = JSON.parse(raw); } catch { throw new TravelError('Malformed JSON'); }
  check(body && typeof body === 'object' && !Array.isArray(body), 'Request body must be a JSON object');
  return body;
}

function createApi(store) {
  const sessions = new Map();

  const token = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];

  function currentUser(req) {
    const s = sessions.get(token(req));
    if (!s || s.expires < store.now() || !Object.hasOwn(store.data.users, s.username)) return null;
    return s.username;
  }

  function cookie(req, value, maxAge) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `sid=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  }

  function signIn(req, res, profile) {
    const id = crypto.randomBytes(32).toString('hex');
    for (const [key, s] of sessions) if (s.expires < store.now()) sessions.delete(key);
    sessions.set(id, { username: profile.username, expires: store.now() + SESSION_MS });
    res.setHeader('Set-Cookie', cookie(req, id, SESSION_MS / 1000));
    return profile;
  }

  function signOut(req, res) {
    sessions.delete(token(req));
    res.setHeader('Set-Cookie', cookie(req, '', 0));
    return { ok: true };
  }

  const publicRoutes = {
    'GET /api/meta': ({ user }) => ({
      cities: CITIES, banks: BANKS, amenities: AMENITIES, coupons: COUPONS,
      seatCharges: { front: seatCharge('1A'), window: seatCharge('10A') },
      user: user ? store.profile(user) : null,
    }),
    'GET /api/flights': ({ query }) => store.searchFlights(query),
    'GET /api/flight': ({ query }) => store.getFlight(query.id),
    'GET /api/hotels': ({ query }) => store.searchHotels(query),
    'GET /api/hotel': ({ query }) => store.getHotel(query.id),
    'POST /api/register': ({ body, req, res }) => signIn(req, res, store.register(body)),
    'POST /api/login': ({ body, req, res }) => signIn(req, res, store.login(body)),
    'POST /api/logout': ({ req, res }) => signOut(req, res),
  };

  const privateRoutes = {
    'GET /api/trips': ({ user }) => store.trips(user),
    'GET /api/booking': ({ user, query }) => store.getBooking(user, query.id),
    'GET /api/wishlist': ({ user }) => store.wishlist(user),
    'POST /api/wishlist': ({ user, body }) => store.toggleWishlist(user, body),
    'POST /api/travellers': ({ user, body }) => store.addTraveller(user, body),
    'POST /api/travellers/remove': ({ user, body }) => store.removeTraveller(user, body),
    'POST /api/payment': ({ user, body }) => store.setPaymentPref(user, body),
    'POST /api/quote': ({ body }) => store.quote(body),
    'POST /api/book': ({ user, body }) => store.book(user, body),
    'POST /api/checkin': ({ user, body }) => store.checkIn(user, body.id),
    'POST /api/cancel': ({ user, body }) => store.cancel(user, body.id),
    'GET /api/complaints': ({ user }) => store.complaints(user),
    'POST /api/complaints': ({ user, body }) => store.addComplaint(user, body),
    'POST /api/account/delete': ({ user, body, req, res }) => {
      store.deleteAccount(user, body);
      return signOut(req, res);
    },
    'GET /api/admin': ({ user }) => store.adminOverview(user),
    'POST /api/admin': ({ user, body }) => store.adminUpdate(user, body),
  };

  return async function handle(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const key = `${req.method} ${url.pathname}`;
      const isPublic = Object.hasOwn(publicRoutes, key);
      check(isPublic || Object.hasOwn(privateRoutes, key), 'Not found', 404);
      let body = {};
      if (req.method !== 'GET') {
        check(req.headers['x-requested-with'] === 'TripWise', 'Missing request header', 403);
        body = await readBody(req);
      }
      const user = currentUser(req);
      if (!isPublic) check(user, 'Please sign in', 401);
      const route = isPublic ? publicRoutes[key] : privateRoutes[key];
      send(200, route({ user, body, query: Object.fromEntries(url.searchParams), req, res }));
    } catch (err) {
      if (err instanceof TravelError) return send(err.status, { error: err.message });
      console.error(err);
      return send(500, { error: 'Something went wrong' });
    }
  };
}

module.exports = { createApi, SECURITY_HEADERS };

'use strict';
const view = document.getElementById('view');
let meta = null;
let draft = null; // item being booked
let prefill = {};

// Builds DOM nodes. Text is always added as text nodes, never parsed as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const money = (n) => `Rs. ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const when = (ms) => new Date(ms).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const day = (offset) => new Date(Date.now() + 19800000 + offset * 86400000).toISOString().slice(0, 10);
const badge = (value) => h('span', { class: `badge ${value}` }, value.replace('_', ' '));
const button = (label, onclick, cls = '', props = {}) => h('button', { type: 'button', class: `btn ${cls}`, onclick, ...props }, label);

let toastTimer;
function toast(message, isError) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.className = isError ? 'error' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TripWise' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: 'Server unavailable' }));
  if (res.status === 401 && meta?.user && path !== 'login') {
    meta.user = null;
    go('login');
  }
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Runs an action and shows any error as a message.
const run = (fn) => async (event) => {
  event?.preventDefault();
  try { await fn(event); } catch (err) { toast(err.message, true); }
};

function field(label, name, props = {}) {
  return h('label', {}, label, h('input', { name, ...props }));
}
function select(label, name, options, value) {
  const el = h('select', { name }, options.map((o) => {
    const [v, text] = Array.isArray(o) ? o : [o, o];
    return h('option', { value: v }, text);
  }));
  if (value !== undefined) el.value = value;
  return h('label', {}, label, el);
}
const values = (form) => Object.fromEntries(new FormData(form));
function form(onsubmit, submitLabel, ...children) {
  return h('form', { class: 'card', onsubmit: run((e) => onsubmit(values(e.target), e.target)) },
    ...children, h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn' }, submitLabel)));
}
const page = (title, ...children) => view.replaceChildren(h('h1', {}, title), ...children.flat().filter(Boolean));
const empty = (text) => h('p', { class: 'card muted' }, text);

function go(route) {
  if (location.hash === `#/${route}`) render();
  else location.hash = `#/${route}`;
}

function drawNav() {
  const current = location.hash.slice(2) || 'flights';
  const links = [['flights', 'Flights'], ['hotels', 'Hotels']];
  if (meta.user) links.push(['wishlist', 'Wishlist'], ['trips', 'My Trips'], ['profile', 'Profile']);
  links.push(['help', 'Help']);
  if (meta.user?.role === 'admin') links.push(['admin', 'Admin']);
  const nodes = links.map(([r, label]) => h('a', { href: `#/${r}`, 'aria-current': r === current ? 'page' : null }, label));
  nodes.push(meta.user
    ? h('button', { type: 'button', onclick: run(async () => { await api('logout', {}); meta.user = null; toast('Signed out'); go('flights'); }) }, `Sign out (${meta.user.username})`)
    : h('a', { href: '#/login' }, 'Sign in'));
  document.getElementById('nav').replaceChildren(...nodes);
}

// ---- Search ----
async function share(type, item) {
  const url = `${location.origin}/?${type}=${encodeURIComponent(item.id)}`;
  const summary = type === 'flight'
    ? `${item.airline} ${item.code}, ${item.from} to ${item.to}, ${item.date} ${item.time} IST, from ${money(item.fare)}`
    : `${item.name}, ${item.city}: ${item.stars}-star, ${money(item.pricePerNight)} per night`;
  try {
    await navigator.clipboard.writeText(`${summary}\n${url}`);
    toast('Summary and link copied');
  } catch {
    prompt('Copy this link', url);
  }
}

function listing(type, item, search) {
  const key = `${type}:${item.id}`;
  const saved = meta.user?.wishlist.includes(key);
  const book = () => {
    draft = { type, item, search };
    if (!meta.user) { toast('Sign in to continue booking'); go('login'); } else go('checkout');
  };
  const info = type === 'flight'
    ? [h('h3', {}, `${item.airline} ${item.code}`),
      h('p', {}, `${item.from} → ${item.to} · ${item.date} at ${item.time} IST`),
      h('p', { class: 'muted' }, `${Math.floor(item.duration / 60)}h ${item.duration % 60}m · ${item.stops ? `${item.stops} stop` : 'Non-stop'} · ${item.seatsLeft} seats left`),
      badge(item.status)]
    : [h('h3', {}, item.name),
      h('p', {}, `${item.city} · ${'★'.repeat(item.stars)} · rated ${item.rating}`),
      h('p', { class: 'muted' }, `${item.amenities.join(', ')} · ${item.roomsLeft} rooms left`)];
  return h('article', { class: 'card' },
    h('div', { class: 'row' }, h('div', {}, ...info),
      h('div', { class: 'price' }, money(type === 'flight' ? item.fare : item.pricePerNight),
        h('p', { class: 'muted' }, type === 'flight' ? 'per traveller, before taxes' : 'per night, before taxes'))),
    h('div', { class: 'actions' },
      button('Book', book, '', { disabled: item.status === 'CANCELLED' }),
      button(saved ? '♥ Saved' : '♡ Wishlist', run(async (e) => {
        if (!meta.user) return go('login');
        const target = e.currentTarget || e.target;
        meta.user = await api('wishlist', { type, id: item.id });
        target.textContent = meta.user.wishlist.includes(key) ? '♥ Saved' : '♡ Wishlist';
      }), 'alt'),
      button('Share', () => share(type, item), 'alt')));
}

function flightsView() {
  const p = prefill.flight || {};
  prefill.flight = null;
  const results = h('section', { 'aria-live': 'polite' });
  const search = form(async (q) => {
    const found = await api(`flights?${new URLSearchParams(q)}`);
    results.replaceChildren(...(found.length
      ? found.map((f) => listing('flight', f, { pax: Number(q.travellers) }))
      : [empty('No flights match. Try another date or filter. Routes include Bengaluru to Delhi, Mumbai, Hyderabad and Chennai, Delhi to Mumbai and Kolkata, and Mumbai to Goa.')]));
  }, 'Search flights',
  h('div', { class: 'grid' },
    select('From', 'from', meta.cities, p.from || 'Bengaluru'),
    select('To', 'to', meta.cities, p.to || 'Delhi'),
    field('Departure date', 'date', { type: 'date', min: day(0), value: p.date || day(1), required: true }),
    field('Travellers', 'travellers', { type: 'number', min: 1, max: 9, value: p.travellers || 1 })),
  h('div', { class: 'grid' },
    select('Airline', 'airline', [['', 'Any'], 'IndiGo', 'Air India', 'Akasa Air', 'SpiceJet']),
    select('Stops', 'stops', [['', 'Any'], ['0', 'Non-stop'], ['1', '1 stop']]),
    field('Min price', 'minPrice', { type: 'number', min: 0 }),
    field('Max price', 'maxPrice', { type: 'number', min: 0 }),
    select('Departs', 'window', [['', 'Any time'], ['morning', 'Before 12:00'], ['afternoon', '12:00-17:00'], ['evening', 'After 17:00']]),
    select('Sort by', 'sort', [['price', 'Price'], ['departure', 'Departure time'], ['duration', 'Duration']])));
  page('Search flights', search, results);
  search.requestSubmit();
}

function hotelsView() {
  const p = prefill.hotel || {};
  prefill.hotel = null;
  const results = h('section', { 'aria-live': 'polite' });
  const search = form(async (q, el) => {
    q.amenities = new FormData(el).getAll('amenity').join(',');
    delete q.amenity;
    const found = await api(`hotels?${new URLSearchParams(q)}`);
    const stay = { checkIn: q.checkIn, checkOut: q.checkOut, rooms: Number(q.rooms), guests: Number(q.guests) };
    results.replaceChildren(...(found.length ? found.map((x) => listing('hotel', x, stay)) : [empty('No hotels match these filters.')]));
  }, 'Search hotels',
  h('div', { class: 'grid' },
    select('City', 'city', meta.cities, p.city || 'Goa'),
    field('Check-in', 'checkIn', { type: 'date', min: day(0), value: p.checkIn || day(3), required: true }),
    field('Check-out', 'checkOut', { type: 'date', min: day(1), value: p.checkOut || day(5), required: true }),
    field('Rooms', 'rooms', { type: 'number', min: 1, max: 5, value: p.rooms || 1 }),
    field('Guests', 'guests', { type: 'number', min: 1, max: 15, value: p.guests || 2 })),
  h('div', { class: 'grid' },
    field('Min nightly tariff', 'minPrice', { type: 'number', min: 0 }),
    field('Max nightly tariff', 'maxPrice', { type: 'number', min: 0 }),
    select('Stars', 'stars', [['', 'Any'], ['3', '3+'], ['4', '4+'], ['5', '5']]),
    select('Sort by', 'sort', [['rating', 'Rating'], ['price', 'Price']])),
  h('div', { class: 'checks' }, meta.amenities.map((a) => h('label', {}, h('input', { type: 'checkbox', name: 'amenity', value: a }), a))));
  page('Search hotels', search, results);
  search.requestSubmit();
}

// ---- Checkout ----
function billTable(bill) {
  const rows = [['Base fare', bill.base], ['Seat selection', bill.seatCharges],
    [bill.coupon ? `Discount (${bill.coupon})` : 'Discount', bill.discount, '− '],
    [`GST (${bill.gstRate * 100}%)`, bill.gst], ['Convenience fee', bill.convenienceFee], ['Total', bill.total]];
  return h('table', { class: 'bill' }, h('tbody', {}, rows.map(([k, v, sign]) => h('tr', {}, h('td', {}, k), h('td', {}, `${v && sign ? sign : ''}${money(v)}`)))));
}

async function checkoutView() {
  if (!draft) return go('flights');
  const { type, search } = draft;
  const isFlight = type === 'flight';
  const item = await api(`${type}?id=${encodeURIComponent(draft.item.id)}`);
  const pax = isFlight ? search.pax || 1 : 0;
  const seats = [];
  const fareBox = h('div', { class: 'card', 'aria-live': 'polite' }, 'Calculating fare…');
  const coupon = h('input', { name: 'coupon', placeholder: Object.keys(meta.coupons).join(', '), autocomplete: 'off' });
  const options = () => ({
    type, itemId: item.id, coupon: coupon.value,
    ...(isFlight ? { pax, seats: seats.length === pax ? seats : [] } : search),
  });
  let quoteId = 0;
  const refresh = async () => {
    const mine = ++quoteId;
    try {
      const bill = await api('quote', options());
      if (mine === quoteId) fareBox.replaceChildren(h('h3', {}, 'Fare breakdown'), billTable(bill));
    } catch (err) {
      if (mine === quoteId) fareBox.replaceChildren(h('p', {}, err.message));
    }
  };

  coupon.addEventListener('change', () => refresh());
  const seatStatus = h('p', { class: 'muted' }, `Optional: pick ${pax} seat(s). Otherwise free seats are assigned.`);
  const seatMap = isFlight && h('div', { class: 'seatmap', role: 'group', 'aria-label': 'Seat map' },
    Array.from({ length: 30 }, (_, i) => h('div', { class: 'seatrow' }, [...'ABC DEF'].map((col) => {
      if (col === ' ') return h('span');
      const seat = `${i + 1}${col}`;
      const charge = i < 2 ? meta.seatCharges.front : 'AF'.includes(col) ? meta.seatCharges.window : 0;
      return h('button', {
        type: 'button', class: `seat${charge ? ' paid' : ''}`, 'aria-pressed': 'false',
        disabled: item.taken.includes(seat), title: charge ? `${seat}: +${money(charge)}` : `${seat}: free`,
        onclick: (e) => {
          const at = seats.indexOf(seat);
          if (at >= 0) seats.splice(at, 1);
          else if (seats.length < pax) seats.push(seat);
          else return toast(`You can select ${pax} seat(s)`, true);
          e.target.setAttribute('aria-pressed', String(at < 0));
          seatStatus.textContent = seats.length
            ? `Selected ${seats.join(', ')} (${seats.length} of ${pax})${seats.length < pax ? '. Seat charges apply once all are picked.' : ''}`
            : `Optional: pick ${pax} seat(s).`;
          return refresh();
        },
      }, seat);
    }))));

  const saved = meta.user.travellers;
  const travellerBlocks = Array.from({ length: pax }, (_, i) => {
    const name = h('input', { name: `name${i}`, required: true, value: saved[i]?.name });
    const age = h('input', { name: `age${i}`, type: 'number', min: 1, max: 120, required: true, value: saved[i]?.age });
    const gender = select('Gender', `gender${i}`, ['Female', 'Male', 'Other'], saved[i]?.gender || 'Female');
    return h('div', { class: 'grid' }, h('label', {}, `Traveller ${i + 1} name`, name), h('label', {}, 'Age', age), gender);
  });

  const pref = meta.user.paymentPref || { mode: 'UPI' };
  const modes = [['UPI', 'UPI'], ['NETBANKING', 'Net Banking']];
  if (!isFlight) modes.push(['PAY_AT_HOTEL', 'Pay at Hotel (up to Rs. 20,000)']);
  const upi = field('UPI ID (use a made-up one)', 'upiId', { value: pref.upiId, placeholder: 'demo@testbank', autocomplete: 'off' });
  const bank = select('Bank', 'bank', meta.banks, pref.bank || meta.banks[0]);
  const mode = select('Payment mode (simulated)', 'mode', modes, pref.mode);
  const showPayment = () => {
    const chosen = mode.querySelector('select').value;
    upi.hidden = chosen !== 'UPI';
    bank.hidden = chosen !== 'NETBANKING';
    upi.style.display = upi.hidden ? 'none' : '';
    bank.style.display = bank.hidden ? 'none' : '';
  };
  mode.addEventListener('change', showPayment);
  showPayment();

  const checkout = form(async (v) => {
    const booking = await api('book', {
      ...options(), seats, phone: v.phone, guestName: v.guestName,
      travellers: travellerBlocks.map((_, i) => ({ name: v[`name${i}`], age: v[`age${i}`], gender: v[`gender${i}`] })),
      payment: { mode: v.mode, upiId: v.upiId, bank: v.bank },
    });
    draft = null;
    toast(`Booking ${booking.id} confirmed`);
    go(`ticket/${booking.id}`);
  }, 'Pay & Book',
  isFlight ? [h('h3', {}, 'Travellers'), ...travellerBlocks, h('h3', {}, 'Seats'), seatStatus, seatMap]
    : field('Lead guest name', 'guestName', { required: true, value: saved[0]?.name }),
  h('div', { class: 'grid' }, field('Contact number (10 digits)', 'phone', { inputmode: 'numeric', required: true }),
    h('label', {}, 'Coupon code', coupon), button('Apply coupon', refresh, 'alt')),
  h('div', { class: 'grid' }, mode, upi, bank));

  const summary = isFlight
    ? `${item.airline} ${item.code} · ${item.from} → ${item.to} · ${item.date} ${item.time} IST · ${pax} traveller(s)`
    : `${item.name}, ${item.city} · ${search.checkIn} to ${search.checkOut} · ${search.rooms} room(s), ${search.guests} guest(s)`;
  page('Checkout', h('p', {}, summary), checkout, fareBox);
  return refresh();
}

// ---- Trips ----
function bookAgain(b) {
  if (b.type === 'flight') {
    prefill.flight = { from: b.from, to: b.to, travellers: b.pax, date: day(1) };
    go('flights');
  } else {
    prefill.hotel = { city: b.city, rooms: b.rooms, guests: b.guests };
    go('hotels');
  }
}

function tripCard(b) {
  const p = b.refundPreview;
  return h('article', { class: 'card' },
    h('h3', {}, b.title),
    h('p', {}, badge(b.status), b.flightStatus && badge(b.flightStatus)),
    h('p', { class: 'muted' }, `Booking ${b.id}${b.pnr ? ` · PNR ${b.pnr} · Seats ${b.seats.join(', ')}` : ''}`),
    h('p', { class: 'muted' }, b.type === 'flight' ? `${b.date} at ${b.time} IST` : `${b.checkIn} to ${b.checkOut}`, ` · Total ${money(b.bill.total)} · Paid ${money(b.paid)}`),
    h('p', { class: 'muted' }, b.history.map((x) => `${x.status.replace('_', ' ')} ${when(x.at)}`).join(' → ')),
    b.flightStatus === 'DELAYED' && b.status !== 'CANCELLED' && h('p', {}, '⚠ This flight is delayed.'),
    p && h('p', { class: 'muted' }, `If cancelled now: charge ${money(p.charge)}, refund ${money(p.refund)} (${p.note})`),
    b.refund && h('p', {}, `Refund ${money(b.refund.refund)}: ${b.refund.note}`),
    h('div', { class: 'actions' },
      button(b.type === 'flight' ? 'E-ticket' : 'Voucher', () => go(`ticket/${b.id}`), 'alt'),
      b.canCheckIn && button('Web check-in', run(async () => { await api('checkin', { id: b.id }); toast('Checked in'); render(); })),
      p && button('Cancel booking', run(async () => {
        if (!confirm(`Cancel ${b.id}? Refund: ${money(p.refund)}`)) return;
        await api('cancel', { id: b.id });
        toast('Booking cancelled');
        render();
      }), 'danger'),
      button('Book again', () => bookAgain(b), 'alt')));
}

async function tripsView() {
  const trips = await api('trips');
  page('My Trips', trips.length ? trips.map(tripCard) : empty('No trips yet.'));
}

async function ticketView(id) {
  const b = await api(`booking?id=${encodeURIComponent(id)}`);
  page(b.type === 'flight' ? 'E-ticket' : 'Hotel voucher', h('article', { class: 'card' },
    h('h3', {}, b.title), h('p', {}, badge(b.status)),
    h('p', {}, `Booking ID ${b.id}${b.pnr ? ` · PNR ${b.pnr}` : ''}`),
    h('p', {}, b.type === 'flight' ? `Departs ${b.date} at ${b.time} IST · Seats ${b.seats.join(', ')}`
      : `Check-in ${b.checkIn}, check-out ${b.checkOut} · ${b.nights} night(s), ${b.rooms} room(s)`),
    h('p', {}, `Travellers: ${b.travellers.map((t) => t.name).join(', ')} · Contact ${b.phone}`),
    h('p', {}, `Payment: ${b.payment.mode.replaceAll('_', ' ')} ${b.payment.upiId || b.payment.bank || ''} (simulated)`),
    billTable(b.bill),
    h('p', { class: 'muted' }, 'Demo document. Not valid for travel.'),
    h('div', { class: 'actions' }, button('Print', () => window.print()), button('My Trips', () => go('trips'), 'alt'))));
}

async function wishlistView() {
  const items = await api('wishlist');
  const stay = { checkIn: day(3), checkOut: day(5), rooms: 1, guests: 2 };
  page('Wishlist', items.length
    ? [h('p', { class: 'muted' }, `Hotels book for ${stay.checkIn} to ${stay.checkOut}; use Hotels search for other dates.`),
      ...items.map(({ type, item }) => listing(type, item, type === 'flight' ? { pax: 1 } : stay))]
    : empty('Nothing saved yet.'));
}

// ---- Account ----
function loginView() {
  const done = (profile) => {
    meta.user = profile;
    toast(`Signed in as ${profile.username}`);
    go(draft ? 'checkout' : 'flights');
  };
  page('Sign in or register',
    form(async (v) => done(await api('login', v)), 'Sign in', h('div', { class: 'grid' },
      field('Username', 'username', { required: true, autocomplete: 'username' }),
      field('Password', 'password', { type: 'password', required: true, autocomplete: 'current-password' }))),
    h('h2', {}, 'Create a demo account'),
    form(async (v) => done(await api('register', v)), 'Register',
      h('p', { class: 'muted' }, 'Use made-up details and a password you do not use anywhere else.'),
      h('div', { class: 'grid' },
        field('Username', 'username', { required: true, autocomplete: 'off' }),
        field('Email', 'email', { type: 'email', required: true, autocomplete: 'off' }),
        field('Mobile (10 digits)', 'mobile', { required: true, autocomplete: 'off' }),
        field('Password (6+ characters)', 'password', { type: 'password', required: true, autocomplete: 'new-password' }))));
}

function profileView() {
  const u = meta.user;
  const update = async (path, body) => { meta.user = await api(path, body); toast('Saved'); render(); };
  const pref = u.paymentPref || {};
  page('Profile',
    h('p', { class: 'card' }, `${u.username} · ${u.email} · ${u.mobile}`),
    h('h2', {}, `Saved travellers (${u.travellers.length}/6)`),
    u.travellers.map((t) => h('div', { class: 'card row' }, h('span', {}, `${t.name}, ${t.age}, ${t.gender}`),
      button('Remove', run(() => update('travellers/remove', { name: t.name })), 'danger'))),
    form((v) => update('travellers', v), 'Add traveller', h('div', { class: 'grid' },
      field('Name', 'name', { required: true }), field('Age', 'age', { type: 'number', min: 1, max: 120, required: true }),
      select('Gender', 'gender', ['Female', 'Male', 'Other']))),
    h('h2', {}, 'Preferred payment mode'),
    form((v) => update('payment', v), 'Save preference', h('div', { class: 'grid' },
      select('Mode', 'mode', [['UPI', 'UPI'], ['NETBANKING', 'Net Banking']], pref.mode || 'UPI'),
      field('UPI ID (for UPI)', 'upiId', { value: pref.upiId, placeholder: 'demo@testbank' }),
      select('Bank (for Net Banking)', 'bank', meta.banks, pref.bank || meta.banks[0]))),
    u.role !== 'admin' && [h('h2', {}, 'Delete account'), form(async (v) => {
      if (!confirm('Permanently delete your account?')) return;
      await api('account/delete', v);
      meta.user = null;
      toast('Account deleted');
      go('flights');
    }, 'Delete my account', field('Confirm your password', 'password', { type: 'password', required: true }))]);
}

async function helpView() {
  const contact = h('p', { class: 'card' }, 'Customer care (simulated): 1800-000-0000 · support@tripwise.example · 24x7');
  if (!meta.user) return page('Help & Customer Care', contact, empty('Sign in to raise a complaint and read replies.'));
  const [trips, complaints] = await Promise.all([api('trips'), api('complaints')]);
  return page('Help & Customer Care', contact,
    form(async (v) => { await api('complaints', v); toast('Complaint submitted'); render(); }, 'Submit complaint',
      h('div', { class: 'grid' }, field('Subject', 'subject', { required: true }),
        select('Related booking (optional)', 'bookingId', [['', 'None'], ...trips.map((t) => [t.id, `${t.id}: ${t.title}`])])),
      h('label', {}, 'Message', h('textarea', { name: 'message', rows: 4, required: true }))),
    h('h2', {}, 'Your complaints'),
    complaints.length ? complaints.map((c) => h('article', { class: 'card' },
      h('h3', {}, c.subject), badge(c.status), h('p', {}, c.message),
      c.bookingId && h('p', { class: 'muted' }, `Booking ${c.bookingId}`),
      c.reply && h('p', {}, h('strong', {}, 'Reply: '), c.reply))) : empty('No complaints.'));
}

// ---- Admin ----
let adminDate = null;
async function adminView(data) {
  const d = data || await api('admin');
  const act = async (body) => { const next = await api('admin', body); toast('Done'); adminView(next); };
  const dates = [...new Set(d.flights.map((f) => f.date))].sort();
  if (!dates.includes(adminDate)) adminDate = dates[0];
  const picker = select('Show flights on', 'date', dates, adminDate);
  picker.addEventListener('change', (e) => { adminDate = e.target.value; adminView(d); });
  const numberBox = (label, value) => h('input', { type: 'number', value, 'aria-label': label });

  const flights = d.flights.filter((f) => f.date === adminDate).map((f) => {
    const price = numberBox(`Fare for ${f.code}`, f.fare);
    return h('article', { class: 'card' },
      h('div', { class: 'row' }, h('div', {}, h('h3', {}, `${f.airline} ${f.code}: ${f.from} → ${f.to}`),
        h('p', { class: 'muted' }, `${f.time} IST · ${f.seatsLeft} seats left`)), badge(f.status)),
      h('div', { class: 'actions' }, h('div', {}, price),
        button('Update fare', run(() => act({ action: 'setFare', id: f.id, fare: price.value })), 'alt'),
        ['ON_TIME', 'DELAYED', 'CANCELLED'].filter((s) => s !== f.status && f.status !== 'CANCELLED').map((s) => button(
          s === 'CANCELLED' ? 'Cancel flight' : `Mark ${s.replace('_', ' ').toLowerCase()}`,
          run(async () => {
            if (s === 'CANCELLED' && !confirm(`Cancel ${f.code} and fully refund its passengers?`)) return;
            await act({ action: 'setFlightStatus', id: f.id, status: s });
          }), s === 'CANCELLED' ? 'danger' : 'alt')),
        button('Remove', run(async () => {
          if (confirm(`Remove ${f.code} on ${f.date}?`)) await act({ action: 'remove', type: 'flight', id: f.id });
        }), 'danger')));
  });

  const hotels = d.hotels.map((x) => {
    const price = numberBox(`Nightly tariff for ${x.name}`, x.pricePerNight);
    const rooms = numberBox(`Rooms at ${x.name}`, x.roomsLeft);
    return h('article', { class: 'card' }, h('h3', {}, `${x.name}, ${x.city}`),
      h('div', { class: 'grid' }, h('label', {}, 'Nightly tariff', price), h('label', {}, 'Rooms available', rooms),
        button('Update', run(() => act({ action: 'setHotel', id: x.id, pricePerNight: price.value, roomsLeft: rooms.value })), 'alt'),
        button('Remove', run(async () => {
          if (confirm(`Remove ${x.name}?`)) await act({ action: 'remove', type: 'hotel', id: x.id });
        }), 'danger')));
  });

  page('Administration',
    h('h2', {}, 'Active bookings'),
    d.bookings.length ? d.bookings.map((b) => h('div', { class: 'card row' },
      h('span', {}, `${b.id} · ${b.username} · ${b.title} `, badge(b.status)),
      button('Mark completed', run(() => act({ action: 'complete', id: b.id })), 'alt'))) : empty('No active bookings.'),
    h('h2', {}, 'Complaints'),
    d.complaints.length ? d.complaints.map((c) => (c.status === 'OPEN'
      ? form((v) => act({ action: 'resolve', id: c.id, reply: v.reply }), 'Send reply',
        h('h3', {}, `${c.subject} (${c.username})`), h('p', {}, c.message), field('Reply', 'reply', { required: true }))
      : h('div', { class: 'card' }, h('h3', {}, c.subject), badge(c.status), h('p', {}, c.reply)))) : empty('No complaints.'),
    h('h2', {}, 'Add a flight'),
    form((v) => act({ action: 'addFlight', ...v }), 'Add flight', h('div', { class: 'grid' },
      field('Flight number', 'code', { required: true }), field('Airline', 'airline', { required: true }),
      select('From', 'from', meta.cities, 'Bengaluru'), select('To', 'to', meta.cities, 'Delhi'),
      field('Date', 'date', { type: 'date', min: day(0), value: day(1), required: true }),
      field('Time (IST)', 'time', { type: 'time', required: true }),
      field('Duration (min)', 'duration', { type: 'number', value: 150, required: true }),
      field('Stops', 'stops', { type: 'number', min: 0, max: 3, value: 0 }),
      field('Fare', 'fare', { type: 'number', required: true }))),
    h('h2', {}, 'Add a hotel'),
    form((v) => act({ action: 'addHotel', ...v }), 'Add hotel', h('div', { class: 'grid' },
      field('Name', 'name', { required: true }), select('City', 'city', meta.cities),
      field('Stars', 'stars', { type: 'number', min: 1, max: 5, value: 3 }),
      field('Nightly tariff', 'pricePerNight', { type: 'number', required: true }),
      field('Rooms', 'roomsLeft', { type: 'number', required: true }),
      field('Amenities (comma separated)', 'amenities', { placeholder: meta.amenities.join(',') }))),
    h('h2', {}, 'Flights'), picker, h('div', {}, flights),
    h('h2', {}, 'Hotels'), hotels);
}

// A shared link such as /?flight=ID or /?hotel=ID shows just that listing.
async function sharedView(type, id) {
  const item = await api(`${type}?id=${encodeURIComponent(id)}`);
  const search = type === 'flight' ? { pax: 1 } : { checkIn: day(3), checkOut: day(5), rooms: 1, guests: 2 };
  page(`Shared ${type}`, listing(type, item, search),
    type === 'hotel' && h('p', { class: 'muted' }, 'Booking from here uses a sample two-night stay. Search Hotels to choose dates.'),
    button('Search more', () => { history.replaceState(null, '', '/'); go(`${type}s`); }, 'alt'));
}

const routes = {
  flights: flightsView, hotels: hotelsView, login: loginView, help: helpView, checkout: checkoutView,
  trips: tripsView, ticket: ticketView, wishlist: wishlistView, profile: profileView, admin: () => adminView(),
};
const needsUser = ['checkout', 'trips', 'ticket', 'wishlist', 'profile', 'admin'];

const render = run(async () => {
  const [name = '', arg] = location.hash.slice(2).split('/');
  drawNav();
  const query = new URLSearchParams(location.search);
  const shared = ['flight', 'hotel'].find((t) => query.has(t));
  if (!name && shared) return sharedView(shared, query.get(shared));
  const route = Object.hasOwn(routes, name) ? name : 'flights';
  if (needsUser.includes(route) && !meta.user) return go('login');
  view.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  return routes[route](arg);
});

window.addEventListener('hashchange', () => render());
run(async () => { meta = await api('meta'); await render(); })();

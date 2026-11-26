# TripWise: flight and hotel booking with trip tracking and administration

A student coursework demo built from a software-requirements report for an online travel booking
application. It is not affiliated with any travel company. **All inventory and payments are simulated.
Do not enter real personal or payment details.**

Node.js with no external dependencies, plus plain HTML, CSS and JavaScript.

## Run

```bash
npm start      # http://127.0.0.1:8080
npm test
```

Demo administrator (seed data from the report): `admin` / `admin123`.
Set the `ADMIN_PASSWORD` environment variable to use a different one.

## Features

- Registration, sign-in, lockout for 60 s after 5 failed attempts, account deletion
- Flight search (7 cities, 112 flights over a rolling 7 days) and hotel search (12 properties) with filters and sorting
- Saved travellers, preferred UPI or Net Banking, seat map, wishlist, share links
- Itemised server-side fare: seat charges, coupons, GST, convenience fee
- E-ticket or voucher, My Trips, web check-in, cancellation with refund preview, Book Again
- Help page with complaints and replies
- Admin: manage flights and hotels, delay or cancel flights (full refund), complete trips, answer complaints

## Pricing and cancellation rules

| Item | Rule |
| --- | --- |
| Seats | Rows 1-2: Rs. 300. Other window seats: Rs. 200. Auto-assigned seats are not charged |
| Coupons | `MMTFLY` 10% off flights (max Rs. 1,500), `MMTSTAY` 15% off hotels (max Rs. 2,000), `WELCOME500` Rs. 500 off from Rs. 3,000 |
| GST | Flights 5%. Hotels by nightly tariff: 0% to Rs. 1,000, 5% to Rs. 7,500, 18% above |
| Fee | Rs. 150 per booking, non-refundable unless the airline cancels |
| Flight cancellation | 24 h or more ahead: Rs. 500 per traveller. Later: 50% of base fare. Closed in the last 2 h |
| Hotel cancellation | Free 48 h or more before check-in, then one night's charge |
| Check-in | 48 h to 1 h before departure |
| Pay at Hotel | Bookings up to Rs. 20,000 |

## Structure

```
server.js        local HTTP server and static files
api/index.js     Vercel serverless entry
lib/store.js     business rules and JSON persistence
lib/fare.js      fares, coupons, GST
lib/app.js       API routes, sessions, security headers
public/          browser app
tests/           node:test suite (domain rules and HTTP)
```

## Security

Salted `scrypt` password hashes, `HttpOnly` `SameSite=Strict` session cookies, a required custom
header on state-changing requests, a 100 KB body limit, a content security policy, masked UPI IDs,
and no card data.

## Limitations

- Locally, data is saved to `data.json` by writing a temporary file and renaming it. Sessions are in memory.
- On Vercel, only `/tmp` is writable and sessions are per instance. Accounts and bookings **reset**
  when the instance is replaced, and with several instances a user may be asked to sign in again.
  A real deployment needs a shared database.
- Room availability is one count per hotel, not per date.
- Completing a trip does not require the travel date to have passed, so the flow can be demonstrated.

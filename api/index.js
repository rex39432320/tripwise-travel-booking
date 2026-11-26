'use strict';
// Vercel serverless entry. /public is served by Vercel itself.
// Only /tmp is writable there, so demo data resets whenever the instance is replaced.
const { Store } = require('../lib/store');
const { createApi } = require('../lib/app');

const store = new Store({
  file: '/tmp/tripwise-data.json',
  adminPassword: process.env.ADMIN_PASSWORD || undefined,
});

module.exports = createApi(store);

'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./lib/store');
const { createApi, SECURITY_HEADERS } = require('./lib/app');

const PUBLIC = path.join(__dirname, 'public');
// A fixed allow-list of static files rules out path traversal.
const FILES = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
};

function createServer(store) {
  const api = createApi(store);
  return http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    if (pathname.startsWith('/api/')) return api(req, res);
    if (req.method !== 'GET' || !Object.hasOwn(FILES, pathname)) {
      res.writeHead(404, SECURITY_HEADERS);
      return res.end('Not found');
    }
    const [file, type] = FILES[pathname];
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': `${type}; charset=utf-8` });
    return fs.createReadStream(path.join(PUBLIC, file)).pipe(res);
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const store = new Store({
    file: process.env.DATA_FILE || path.join(__dirname, 'data.json'),
    adminPassword: process.env.ADMIN_PASSWORD || undefined,
  });
  createServer(store).listen(port, '127.0.0.1', () => console.log(`TripWise running at http://127.0.0.1:${port}`));
}

module.exports = { createServer };

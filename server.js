// Local dev server — mirrors the Vercel deployment exactly (same handler, same routes).
// Run:  node server.js   →   http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const handler = require('./api/index');

const PORT = process.env.PORT || 3000;
const WEB = path.join(__dirname, 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api' || u.pathname.startsWith('/api/')) return handler(req, res);
  if (u.pathname === '/.well-known/pacioli.json') return handler(req, res); // agent discovery, same as Vercel
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(WEB, path.normalize(p));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('not found');
  }
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => {
  console.log('PACIOLI running  →  http://localhost:' + PORT + '   (dashboard) ');
  console.log('                  →  http://localhost:' + PORT + '/api/state   (ledger API)');
});

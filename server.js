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
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendFile(res, file, status) {
  res.statusCode = status || 200;
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const ext = path.extname(file);
  // fonts are content-addressed by name and never change; everything else must revalidate,
  // because the static files are not fingerprinted and a demo deploy should never look stale
  res.setHeader('Cache-Control', ext === '.woff2' || ext === '.woff'
    ? 'public, max-age=31536000, immutable'
    : 'no-cache');
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('could not read file'); }
    else res.destroy();
  });
  stream.pipe(res);
}

http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, 'http://localhost'); }
  catch { res.statusCode = 400; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('bad request'); }
  if (u.pathname === '/api' || u.pathname.startsWith('/api/')) return handler(req, res);
  if (u.pathname === '/.well-known/pacioli.json') return handler(req, res); // agent discovery, same as Vercel
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
  if (p === '/') p = '/index.html';
  const file = path.join(WEB, path.normalize(p));
  const inside = file === WEB || file.startsWith(WEB + path.sep);
  let isFile = false;
  try { isFile = inside && fs.existsSync(file) && fs.statSync(file).isFile(); } catch { isFile = false; }
  if (isFile) return sendFile(res, file, 200);
  const notFound = path.join(WEB, '404.html');
  if (fs.existsSync(notFound)) return sendFile(res, notFound, 404);
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('not found');
}).listen(PORT, () => {
  console.log('PACIOLI running  →  http://localhost:' + PORT + '   (site)');
  console.log('                  →  http://localhost:' + PORT + '/api/state   (ledger API)');
});

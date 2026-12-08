// ============================================================
//  Pacioli — double-entry receipts for software agents
//  One zero-dependency serverless function:
//  ECDSA P-256 signing (WebCrypto-verifiable in any browser) ·
//  reconciliation · confirmation gate · rollback ·
//  dishonest-merchant simulation · public disputes ·
//  DURABLE LEDGER: state lives in the `ledger` branch of the
//  repo — one commit per mutation, so the git history itself
//  is the append-only audit journal. Signing keys are derived
//  deterministically from GITHUB_TOKEN, which makes them
//  stable across cold starts and redeploys without ever
//  storing a private key in the repo.
// ============================================================
const crypto = require('crypto');

// ---------- durable storage configuration ----------
const GH_API = 'https://api.github.com';
const GH_REPO = process.env.PACIOLI_REPO || 'onchaindc/pacioli';
const GH_BRANCH = process.env.PACIOLI_BRANCH || 'ledger';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const DURABLE = Boolean(GH_TOKEN);

// ---------- identities ----------
// Without a deployment secret, keys are ephemeral (fine for local dev; the
// UI labels the state honestly). With GITHUB_TOKEN set, keys are derived
// from it via HKDF — stable for the lifetime of the token, never stored.
function makeIdentity(id, role, privateKey) {
  return { id, role, privateKey, publicKey: crypto.createPublicKey(privateKey) };
}
function ephemeralIdentities() {
  const gen = (id, role) => makeIdentity(id, role, crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
  return {
    agent: gen('agent://demo-buyer', 'buyer-agent'),
    honest: gen('site://meridian-supply', 'merchant'),
    villain: gen('site://cobalt-digital', 'merchant'),
  };
}
// SEC1 ECPrivateKey: SEQUENCE { INTEGER 1, OCTET STRING d, [0] OID P-256 }
function scalarToSec1(d) {
  const dBuf = Buffer.from(d.toString(16).padStart(64, '0'), 'hex');
  return Buffer.concat([
    Buffer.from([0x30, 0x31, 0x02, 0x01, 0x01, 0x04, 0x20]), dBuf,
    Buffer.from([0xa0, 0x0a, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]),
  ]);
}
function deriveIdentities(seed) {
  // curve order of P-256 (n) — scalars are reduced into [1, n-1]
  const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const derive = (id, role, salt) => {
    const bytes = Buffer.from(crypto.hkdfSync('sha256', seed, Buffer.from('pacioli-keys-v1'), Buffer.from(salt), 48));
    let d = BigInt('0x' + bytes.toString('hex')) % n;
    if (d < 1n) d = 1n;
    return makeIdentity(id, role, crypto.createPrivateKey({ key: scalarToSec1(d), format: 'der', type: 'sec1' }));
  };
  return {
    agent: derive('agent://demo-buyer', 'buyer-agent', 'agent'),
    honest: derive('site://meridian-supply', 'merchant', 'honest'),
    villain: derive('site://cobalt-digital', 'merchant', 'villain'),
  };
}
let _idents = null;
function identities() {
  if (!_idents) _idents = DURABLE ? deriveIdentities(Buffer.from(GH_TOKEN, 'utf8')) : ephemeralIdentities();
  return _idents;
}
function keyHex(idn) {
  return idn.publicKey.export({ type: 'spki', format: 'der' }).toString('hex');
}
function fingerprint(idn) {
  return crypto.createHash('sha256').update(keyHex(idn)).digest('hex').slice(0, 20).match(/.{4}/g).join(':');
}

// ---------- canonical JSON ----------
// Keys sorted recursively, integers only, undefined dropped. Any third party can
// re-serialize a claim in any key order and still verify the signature — the
// foundation that makes "both sides signed the same thing" meaningful.
function canon(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new TypeError('Pacioli canonical JSON: floats are forbidden (money and quantities are integers)');
    }
    return String(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canon).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value)
      .filter(k => value[k] !== undefined)
      .sort()
      .map(k => JSON.stringify(k) + ':' + canon(value[k]))
      .join(',') + '}';
  }
  throw new TypeError('Pacioli canonical JSON: unsupported type ' + typeof value);
}
const payloadOf = (claim) => Buffer.from(canon(claim), 'utf8');

// Node signs/verifies ECDSA in ASN.1 DER; WebCrypto in the browser expects the raw
// fixed-width r||s form. Receipts store the RAW 64-byte signature so any browser can
// re-verify them directly with crypto.subtle — no library, no trust in this server.
function derToRaw(der) {
  let i = 2; // skip SEQUENCE tag + length (P-256 signatures are always short-form)
  const readInt = () => {
    const len = der[i + 1];
    const v = der.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    let st = 0; while (st < v.length && v[st] === 0) st++;
    const out = Buffer.alloc(32);
    v.subarray(st).copy(out, 32 - (v.length - st));
    return out;
  };
  return Buffer.concat([readInt(), readInt()]);
}
function rawToDer(raw) {
  const trim = (b) => {
    let s = 0; while (s < b.length && b[s] === 0) s++;
    b = b.subarray(s);
    return b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b;
  };
  const r = trim(raw.subarray(0, 32)), s = trim(raw.subarray(32, 64));
  const body = Buffer.concat([Buffer.from([0x02, r.length]), r, Buffer.from([0x02, s.length]), s]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}
function signClaim(idn, claim) {
  return derToRaw(crypto.sign('sha256', payloadOf(claim), idn.privateKey)).toString('hex');
}
function verifyClaim(publicKeyHex, claim, sigHex) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKeyHex, 'hex'), type: 'spki', format: 'der' });
    const raw = Buffer.from(sigHex, 'hex');
    if (raw.length !== 64) return false;
    return crypto.verify('sha256', payloadOf(claim), key, rawToDer(raw));
  } catch (e) {
    return false;
  }
}

// ---------- durable ledger client (GitHub contents API) ----------
// Reads are conditional (If-None-Match) and micro-cached per instance; writes are
// SHA-locked with retry, so concurrent serverless instances cannot clobber each
// other. Every write is a commit on the ledger branch — an append-only journal.
const ledger = { state: null, sha: null, fetchedAt: 0 };
function emptyState() {
  return {
    version: 2,
    started_at: new Date().toISOString(),
    receipts: [],
    flipped: false,
    seq: 0,
    wallet: 100,
  };
}
function ghHeaders(etag) {
  const h = {
    Authorization: 'Bearer ' + GH_TOKEN,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'pacioli-ledger',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (etag) h['If-None-Match'] = etag;
  return h;
}
async function ghLoad(force) {
  if (!DURABLE) return null;
  if (!force && ledger.state && Date.now() - ledger.fetchedAt < 1500) return ledger.state;
  const url = `${GH_API}/repos/${GH_REPO}/contents/state.json?ref=${GH_BRANCH}`;
  const res = await fetch(url, { headers: ghHeaders(ledger.sha) });
  if (res.status === 304) { ledger.fetchedAt = Date.now(); return ledger.state; }
  if (res.status === 404) return null; // empty ledger branch — first boot
  if (!res.ok) throw new Error('ledger read failed: GitHub API ' + res.status);
  const body = await res.json();
  ledger.sha = body.sha;
  ledger.state = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
  ledger.fetchedAt = Date.now();
  return ledger.state;
}
async function ghSave(st, message) {
  const content = Buffer.from(JSON.stringify(st, null, 2), 'utf8').toString('base64');
  const res = await fetch(`${GH_API}/repos/${GH_REPO}/contents/state.json`, {
    method: 'PUT',
    headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, content, branch: GH_BRANCH, sha: ledger.sha || undefined }),
  });
  if (res.status === 409 || res.status === 422) return null; // sha conflict → caller retries on fresh state
  if (!res.ok) throw new Error('ledger write failed: GitHub API ' + res.status);
  const body = await res.json();
  ledger.sha = body.content.sha;
  ledger.state = st;
  ledger.fetchedAt = Date.now();
  return ledger.sha;
}
// Run a mutation against the shared state. `mutate` must be a pure transform so it
// can be re-applied if another instance won the race meanwhile.
async function withLedger(mutate, message) {
  if (!DURABLE) {
    if (!ledger.state) ledger.state = emptyState();
    return { out: mutate(ledger.state), rev: null };
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = (await ghLoad(true)) || emptyState();
    const next = JSON.parse(JSON.stringify(cur));
    const out = mutate(next);
    // a refusal or an error leaves the state untouched — don't commit noise
    if (JSON.stringify(next) === JSON.stringify(cur)) {
      return { out, rev: ledger.sha ? ledger.sha.slice(0, 7) : null };
    }
    const sha = await ghSave(next, message);
    if (sha !== null) return { out, rev: sha.slice(0, 7) };
  }
  throw new Error('ledger busy — another writer kept winning the race, try again');
}

// ---------- simulation constants ----------
const CATALOG = { 'usb-c-cable': 9, 'monitor-stand': 24, 'webcam': 12 };
const CANCEL_WINDOW_MS = 10 * 60 * 1000; // compensable window: 10 minutes
const START_WALLET = 100;

const now = () => new Date().toISOString();
const nextActionId = (st) => 'act_' + (++st.seq).toString(36).padStart(4, '0');

// ---------- reconciliation: two valid signatures must tell the same story ----------
function reconcile(agent_claim, site_claim) {
  const diffs = [];
  if (agent_claim.action !== site_claim.action) {
    diffs.push({ field: 'action', agent: agent_claim.action, site: site_claim.action });
  }
  if (JSON.stringify(agent_claim.params) !== JSON.stringify(site_claim.params)) {
    diffs.push({ field: 'params', agent: agent_claim.params, site: site_claim.params });
  }
  const aO = agent_claim.observed || {};
  const sR = site_claim.responded || {};
  // compare only the outcome fields BOTH sides assert
  for (const k of Object.keys(sR)) {
    if (k in aO && aO[k] !== sR[k]) diffs.push({ field: k, agent: aO[k], site: sR[k] });
  }
  return diffs;
}

// ---------- actions (pure transforms of the ledger state) ----------
function doBuy(idents, st, { site, item, qty, irreversible, confirm }) {
  if (!site || !idents[site] || site === 'agent') return { error: 'unknown merchant — expected "honest" or "villain"' };
  if (!CATALOG[item]) return { error: 'unknown item: ' + item };
  qty = Math.max(1, Math.min(9, parseInt(qty, 10) || 1));
  const price = CATALOG[item] * qty;
  if (st.wallet < price) return { error: 'insufficient wallet balance' };
  const reversibility = irreversible ? 'irreversible' : 'compensable';
  const action_id = nextActionId(st);

  // PRE-FLIGHT: the agent refuses irreversible actions until a human explicitly confirms.
  if (irreversible && !confirm) {
    return {
      refusal: true,
      action_id,
      warning:
        'This order settles immediately and cannot be compensated, cancelled, or rolled back. ' +
        'Once both signatures are applied the receipt is permanent. Continue only if you accept these terms.',
      preview: { site: idents[site].id, action: 'order', params: { item, qty, price, reversibility } },
    };
  }

  const merchant = idents[site];
  const agent = idents.agent;

  // what actually happens in the simulation
  const delivered_qty = (site === 'villain' && st.flipped) ? Math.max(0, qty - 1) : qty;
  st.wallet -= price;

  // buyer agent signs what it requested AND what it observed (buyer-verifiable outcome)
  const agent_claim = {
    action_id, site_id: merchant.id, agent_id: agent.id, action: 'order', timestamp: now(),
    params: { item, qty, price, reversibility },
    observed: { order_confirmed: true, delivered_qty, wallet_debited: price },
  };
  // the site signs what it CLAIMS it served
  const site_claim = {
    action_id, site_id: merchant.id, agent_id: agent.id, action: 'order', timestamp: now(),
    params: { item, qty, price, reversibility },
    responded: { order_confirmed: true, delivered_qty: qty, settled: Boolean(irreversible) },
  };
  const diffs = reconcile(agent_claim, site_claim);
  const receipt = {
    action_id, site, site_id: merchant.id, agent_id: agent.id,
    timestamp: agent_claim.timestamp, action: 'order',
    params: { item, qty, price }, reversibility,
    agent_claim, agent_sig: signClaim(agent, agent_claim),
    site_claim, site_sig: signClaim(merchant, site_claim),
    status: diffs.length ? 'disputed' : 'reconciled',
  };
  if (diffs.length) receipt.dispute = diffs;
  st.receipts.push(receipt);
  return { receipt, wallet: st.wallet };
}

function doRefund(idents, st, { action_id }) {
  const order = st.receipts.find(r => r.action_id === action_id && r.action === 'order' && r.status === 'reconciled');
  if (!order) return { error: 'no reconciled order found for ' + (action_id || '(missing action_id)') };
  // an order can be compensated exactly once — otherwise a repeated refund would mint
  // money against the same receipt
  if (st.receipts.some(x => (x.action === 'refund' || x.action === 'cancel') && x.params && x.params.order === action_id)) {
    return { error: 'order already compensated — no double refund' };
  }
  const merchant = idents[order.site];
  const agent = idents.agent;
  const amount = order.params.price;
  // what actually happens: the flipped villain signs "refund sent" but keeps the money
  const credited = !(order.site === 'villain' && st.flipped);
  if (credited) st.wallet += amount;
  const new_id = nextActionId(st);
  const agent_claim = {
    action_id: new_id, site_id: merchant.id, agent_id: agent.id, action: 'refund', timestamp: now(),
    params: { order: order.action_id, amount },
    observed: { refund_issued: true, wallet_credited: credited ? amount : 0 },
  };
  const site_claim = {
    action_id: new_id, site_id: merchant.id, agent_id: agent.id, action: 'refund', timestamp: now(),
    params: { order: order.action_id, amount },
    responded: { refund_issued: true, wallet_credited: amount },
  };
  const diffs = reconcile(agent_claim, site_claim);
  const receipt = {
    action_id: new_id, site: order.site, site_id: merchant.id, agent_id: agent.id,
    timestamp: agent_claim.timestamp, action: 'refund',
    params: { order: order.action_id, amount }, reversibility: 'irreversible',
    agent_claim, agent_sig: signClaim(agent, agent_claim),
    site_claim, site_sig: signClaim(merchant, site_claim),
    status: diffs.length ? 'disputed' : 'reconciled',
  };
  if (diffs.length) receipt.dispute = diffs;
  st.receipts.push(receipt);
  return { receipt, wallet: st.wallet };
}

function doCancel(idents, st, { action_id }) {
  const rec = st.receipts.find(r => r.action_id === action_id && r.action === 'order' && r.status === 'reconciled');
  if (!rec) return { error: 'no reconciled order found for ' + (action_id || '(missing action_id)') };
  if (rec.reversibility === 'irreversible') {
    return { error: 'refused: irreversible receipt — no undo window exists' };
  }
  if (st.receipts.some(x => x.action === 'refund' && x.params && x.params.order === action_id)) {
    return { error: 'order already refunded — cannot also roll back (no double compensation)' };
  }
  const age = Date.now() - new Date(rec.timestamp).getTime();
  if (age > CANCEL_WINDOW_MS) {
    return { error: 'compensation window closed (window is ' + Math.round(CANCEL_WINDOW_MS / 60000) + ' min)' };
  }
  const merchant = idents[rec.site];
  const agent = idents.agent;
  const price = rec.params.price;
  const compensated = !(rec.site === 'villain' && st.flipped);
  if (compensated) st.wallet += price;

  // double-signed compensation pair, bound to the action it cancels
  const agent_claim = {
    action_id: rec.action_id, site_id: merchant.id, agent_id: agent.id, action: 'cancel', timestamp: now(),
    params: { order: rec.action_id, refund: price },
    observed: { cancelled: true, wallet_credited: compensated ? price : 0 },
  };
  const site_claim = {
    action_id: rec.action_id, site_id: merchant.id, agent_id: agent.id, action: 'cancel', timestamp: now(),
    params: { order: rec.action_id, refund: price },
    responded: { cancelled: true, wallet_credited: price },
  };
  rec.compensation = {
    action: 'cancel',
    agent_claim, agent_sig: signClaim(agent, agent_claim),
    site_claim, site_sig: signClaim(merchant, site_claim),
  };
  if (compensated) {
    rec.status = 'rolled_back';
  } else {
    // the rollback attempt exposed the lie: the site signs "credited" but the wallet did not move
    rec.status = 'disputed';
    rec.dispute = [{ field: 'wallet_credited', agent: 0, site: price }];
  }
  return { receipt: rec, wallet: st.wallet };
}

function doFlip(st) {
  st.flipped = !st.flipped;
  return {
    flipped: st.flipped,
    message: st.flipped
      ? 'Simulation on — Cobalt Digital now ships fewer items than paid for and signs refunds it never sends.'
      : 'Simulation off — Cobalt Digital is honest again.',
  };
}

// ---------- snapshot ----------
function scoreFor(st, short) {
  const rel = st.receipts.filter(r => r.site === short);
  const reconciled = rel.filter(r => r.status === 'reconciled').length;
  const disputed = rel.filter(r => r.status === 'disputed').length;
  const rolled_back = rel.filter(r => r.status === 'rolled_back').length;
  const total = reconciled + disputed;
  return {
    reconciled, disputed, rolled_back, total,
    score: total ? Math.round((100 * reconciled) / total) : 100,
    flagged: disputed > 0,
  };
}

async function snapshot() {
  const st = (await ghLoad(false)) || (DURABLE ? emptyState() : (ledger.state || emptyState()));
  const idents = identities();
  const keys = {};
  for (const [k, idn] of Object.entries(idents)) {
    keys[k] = { id: idn.id, role: idn.role, algorithm: 'ECDSA P-256', public_key: keyHex(idn), fingerprint: fingerprint(idn) };
  }
  const receipts = st.receipts.map(r => {
    const siteKey = keys[r.site].public_key;
    const out = {
      ...r,
      agent_sig_ok: verifyClaim(keys.agent.public_key, r.agent_claim, r.agent_sig),
      site_sig_ok: verifyClaim(siteKey, r.site_claim, r.site_sig),
    };
    // a compensation receipt carries one more double-signed pair — verify it too, so
    // "rolled back" is evidence rather than a trusted label
    if (r.compensation) {
      out.compensation = {
        ...r.compensation,
        agent_sig_ok: verifyClaim(keys.agent.public_key, r.compensation.agent_claim, r.compensation.agent_sig),
        site_sig_ok: verifyClaim(siteKey, r.compensation.site_claim, r.compensation.site_sig),
      };
    }
    return out;
  });
  return {
    name: 'Pacioli',
    tagline: 'double-entry receipts for software agents',
    protocol_version: '0.2',
    started_at: st.started_at,
    flipped: st.flipped,
    wallet: st.wallet,
    seq: st.seq,
    cancel_window_ms: CANCEL_WINDOW_MS,
    catalog: CATALOG,
    durable: DURABLE,
    rev: DURABLE ? (ledger.sha || '').slice(0, 7) : null,
    keys,
    scores: { honest: scoreFor(st, 'honest'), villain: scoreFor(st, 'villain') },
    receipts,
  };
}

// ---------- agent discovery manifest (/.well-known/pacioli.json) ----------
// A machine-readable capability document so OTHER agents can discover the
// protocol, the catalog, the trust scores and the verification recipe before
// transacting. This is what makes a merchant "agentic-web native".
async function manifest() {
  const s = await snapshot();
  return {
    '@pacioli/protocol': '0.2',
    name: 'Pacioli',
    summary: 'double-entry receipts for agent commerce — both parties sign; agreement reconciles; disagreement is public, verifiable evidence',
    discovery: 'agents should read this file before transacting, then re-verify every receipt they receive',
    signature: {
      algorithm: 'ECDSA P-256',
      canonicalization: 'JSON with recursively sorted keys, integers only, undefined dropped',
      encoding: 'raw 64-byte r||s, hex — verifiable with WebCrypto crypto.subtle.verify',
    },
    endpoints: {
      state: 'GET /api/state',
      buy: 'POST /api/buy { site, item, qty, irreversible?, confirm? }',
      refund: 'POST /api/refund { action_id }',
      cancel: 'POST /api/cancel { action_id }',
      flip: 'POST /api/flip (operator test harness)',
      reset: 'POST /api/reset (operator)',
    },
    catalog: CATALOG,
    cancel_window_ms: CANCEL_WINDOW_MS,
    merchants: {
      'site://meridian-supply': { key: 'honest', ...s.scores.honest },
      'site://cobalt-digital': { key: 'villain', ...s.scores.villain },
    },
    keys: s.keys,
    wallet: s.wallet,
    verify_recipe: 'canonicalize(claim) -> bytes; crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"}, importKey("spki", public_key), raw64sig, bytes)',
    durable_ledger: DURABLE,
    ledger_rev: s.rev,
  };
}

// ---------- router ----------
function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj, null, 2));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', c => { d += c; });
    req.on('end', () => { if (!d) return resolve({}); try { resolve(JSON.parse(d)); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// mutations return { out, rev } — unwrap and attach the ledger revision
const wrap = (p) => p.then(({ out, rev }) => (out && typeof out === 'object' ? Object.assign(out, { rev }) : out));

const routes = {
  state:    { method: 'GET',  fn: () => snapshot() },
  manifest: { method: 'GET',  fn: () => manifest() },
  buy:      { method: 'POST', fn: (b) => wrap(withLedger(st => doBuy(identities(), st, b), 'receipt: order from ' + (b.site || '?'))) },
  refund:   { method: 'POST', fn: (b) => wrap(withLedger(st => doRefund(identities(), st, b), 'receipt: refund of ' + (b.action_id || '?'))) },
  cancel:   { method: 'POST', fn: (b) => wrap(withLedger(st => doCancel(identities(), st, b), 'receipt: rollback of ' + (b.action_id || '?'))) },
  flip:     { method: 'POST', fn: () => wrap(withLedger(doFlip, 'test harness: merchant honesty toggled')) },
  reset:    {
    method: 'POST',
    fn: () => wrap(withLedger((st) => {
      st.started_at = now();
      st.receipts = [];
      st.flipped = false;
      st.seq = 0;
      st.wallet = START_WALLET;
      return { ok: true, message: 'Ledger reset — signing keys unchanged (derived from the deployment secret)' };
    }, 'ledger reset by operator')),
  },
};

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let u;
  try { u = new URL(req.url, 'http://local'); } catch { u = new URL('/api/state', 'http://local'); }
  let route = (u.searchParams.get('route') || '').toLowerCase();
  if (!route) {
    const p = u.pathname.replace(/\.json$/, '').replace(/\/+$/, '');
    if (p === '/.well-known/pacioli') route = 'manifest';
    else route = p.replace(/^\/api\/?/, '').toLowerCase() || 'state';
  }
  const def = routes[route];
  if (!def) return json(res, 404, { error: 'unknown route', available: Object.keys(routes) });
  if (req.method !== def.method) return json(res, 405, { error: req.method + ' not allowed, use ' + def.method });
  const body = def.method === 'POST' ? await readBody(req) : {};
  try { return json(res, 200, await def.fn(body)); }
  catch (e) { return json(res, 503, { error: String((e && e.message) || e) }); }
};

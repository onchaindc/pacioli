// ============================================================
//  Pacioli — double-entry receipts for software agents
//  One zero-dependency serverless function:
//  ECDSA P-256 signing (WebCrypto-verifiable in any browser) ·
//  reconciliation · confirmation gate · rollback ·
//  dishonest-merchant simulation · public disputes.
// ============================================================
const crypto = require('crypto');

// ---------- identities & signing ----------
function makeIdentity(id, role) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { id, role, publicKey, privateKey };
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

// ---------- simulation constants ----------
const CATALOG = { 'usb-c-cable': 9, 'monitor-stand': 24, 'webcam': 12 };
const CANCEL_WINDOW_MS = 10 * 60 * 1000; // compensable window: 10 minutes
const START_WALLET = 100;

// ---------- state (in-memory; a cold start = fresh ledger) ----------
let state = null;
function resetState() {
  state = {
    started_at: new Date().toISOString(),
    identities: {
      agent: makeIdentity('agent://demo-buyer', 'buyer-agent'),
      honest: makeIdentity('site://meridian-supply', 'merchant'),
      villain: makeIdentity('site://cobalt-digital', 'merchant'),
    },
    receipts: [],
    flipped: false,
    seq: 0,
    wallet: START_WALLET,
  };
  return state;
}
if (!state) resetState();

const now = () => new Date().toISOString();
const nextActionId = () => 'act_' + (++state.seq).toString(36).padStart(4, '0');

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

// ---------- actions ----------
function doBuy({ site, item, qty, irreversible, confirm }) {
  if (!site || !state.identities[site] || site === 'agent') return { error: 'unknown merchant — expected "honest" or "villain"' };
  if (!CATALOG[item]) return { error: 'unknown item: ' + item };
  qty = Math.max(1, Math.min(9, parseInt(qty, 10) || 1));
  const price = CATALOG[item] * qty;
  if (state.wallet < price) return { error: 'insufficient wallet balance' };
  const reversibility = irreversible ? 'irreversible' : 'compensable';
  const action_id = nextActionId();

  // PRE-FLIGHT: the agent refuses irreversible actions until a human explicitly confirms.
  if (irreversible && !confirm) {
    return {
      refusal: true,
      action_id,
      warning:
        'This order settles immediately and cannot be compensated, cancelled, or rolled back. ' +
        'Once both signatures are applied the receipt is permanent. Continue only if you accept these terms.',
      preview: { site: state.identities[site].id, action: 'order', params: { item, qty, price, reversibility } },
    };
  }

  const merchant = state.identities[site];
  const agent = state.identities.agent;

  // what actually happens in the simulation
  const delivered_qty = (site === 'villain' && state.flipped) ? Math.max(0, qty - 1) : qty;
  state.wallet -= price;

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
  state.receipts.push(receipt);
  return { receipt, wallet: state.wallet };
}

function doRefund({ action_id }) {
  const order = state.receipts.find(r => r.action_id === action_id && r.action === 'order' && r.status === 'reconciled');
  if (!order) return { error: 'no reconciled order found for ' + (action_id || '(missing action_id)') };
  const merchant = state.identities[order.site];
  const agent = state.identities.agent;
  const amount = order.params.price;
  // what actually happens: the flipped villain signs "refund sent" but keeps the money
  const credited = !(order.site === 'villain' && state.flipped);
  if (credited) state.wallet += amount;
  const new_id = nextActionId();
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
  state.receipts.push(receipt);
  return { receipt, wallet: state.wallet };
}

function doCancel({ action_id }) {
  const rec = state.receipts.find(r => r.action_id === action_id && r.action === 'order' && r.status === 'reconciled');
  if (!rec) return { error: 'no reconciled order found for ' + (action_id || '(missing action_id)') };
  if (rec.reversibility === 'irreversible') {
    return { error: 'refused: irreversible receipt — no undo window exists' };
  }
  if (state.receipts.some(x => x.action === 'refund' && x.params && x.params.order === action_id)) {
    return { error: 'order already refunded — cannot also roll back (no double compensation)' };
  }
  const age = Date.now() - new Date(rec.timestamp).getTime();
  if (age > CANCEL_WINDOW_MS) {
    return { error: 'compensation window closed (window is ' + Math.round(CANCEL_WINDOW_MS / 60000) + ' min)' };
  }
  const merchant = state.identities[rec.site];
  const agent = state.identities.agent;
  const price = rec.params.price;
  const compensated = !(rec.site === 'villain' && state.flipped);
  if (compensated) state.wallet += price;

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
  return { receipt: rec, wallet: state.wallet };
}

function doFlip() {
  state.flipped = !state.flipped;
  return {
    flipped: state.flipped,
    message: state.flipped
      ? 'Simulation on — Cobalt Digital now ships fewer items than paid for and signs refunds it never sends.'
      : 'Simulation off — Cobalt Digital is honest again.',
  };
}

// ---------- snapshot ----------
function scoreFor(short) {
  const rel = state.receipts.filter(r => r.site === short);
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

function snapshot() {
  const keys = {};
  for (const [k, idn] of Object.entries(state.identities)) {
    keys[k] = { id: idn.id, role: idn.role, algorithm: 'ECDSA P-256', public_key: keyHex(idn), fingerprint: fingerprint(idn) };
  }
  const receipts = state.receipts.map(r => ({
    ...r,
    agent_sig_ok: verifyClaim(keys.agent.public_key, r.agent_claim, r.agent_sig),
    site_sig_ok: verifyClaim(keys[r.site].public_key, r.site_claim, r.site_sig),
  }));
  return {
    name: 'Pacioli',
    tagline: 'double-entry receipts for software agents',
    started_at: state.started_at,
    flipped: state.flipped,
    wallet: state.wallet,
    seq: state.seq,
    cancel_window_ms: CANCEL_WINDOW_MS,
    catalog: CATALOG,
    keys,
    scores: { honest: scoreFor('honest'), villain: scoreFor('villain') },
    receipts,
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

const routes = {
  state:  { method: 'GET',  fn: () => snapshot() },
  buy:    { method: 'POST', fn: b => doBuy(b) },
  refund: { method: 'POST', fn: b => doRefund(b) },
  cancel: { method: 'POST', fn: b => doCancel(b) },
  flip:   { method: 'POST', fn: () => doFlip() },
  reset:  {
    method: 'POST',
    fn: () => { resetState(); return { ok: true, message: 'Ledger reset — new signing keys generated' }; },
  },
};

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let u;
  try { u = new URL(req.url, 'http://local'); } catch { u = new URL('/api/state', 'http://local'); }
  const route = (u.searchParams.get('route') || u.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '') || 'state').toLowerCase();
  const def = routes[route];
  if (!def) return json(res, 404, { error: 'unknown route', available: Object.keys(routes) });
  if (req.method !== def.method) return json(res, 405, { error: req.method + ' not allowed, use ' + def.method });
  const body = def.method === 'POST' ? await readBody(req) : {};
  try { return json(res, 200, def.fn(body)); }
  catch (e) { return json(res, 500, { error: String((e && e.message) || e) }); }
};

module.exports.__internals = { resetState, doBuy, doRefund, doCancel, doFlip, snapshot, reconcile, verifyClaim };

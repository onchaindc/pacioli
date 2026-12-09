// ============================================================
//  Pacioli — double-entry receipts for software agents
//  One zero-dependency serverless function, four signing
//  identities, one real networked flow:
//
//    buyer agent  --HTTP-->  merchant endpoint  --HTTP-->  bank
//
//  · The agent and each merchant hold INDEPENDENT ECDSA P-256
//    keys. The agent calls the merchant over real HTTP, verifies
//    the merchant's signature itself, signs what it observed,
//    and submits the pair to the ledger.
//  · The ledger trusts no caller: it re-verifies BOTH signatures
//    at journal time, reconciles the two claims, and writes one
//    commit per mutation (git history = append-only audit journal
//    on the `journal` branch, which carries the full app tree).
//  · Money moves only against merchant-signed settlement
//    instructions; the bank answers with a BANK-SIGNED settlement
//    receipt. A merchant that signs "refund sent" but never
//    instructs the bank is caught by the agent's own observation.
//  · Signing keys are derived from the deployment secret via
//    HKDF — stable across cold starts, never stored.
// ============================================================
const crypto = require('crypto');

// ---------- durable storage configuration ----------
const GH_API = 'https://api.github.com';
const GH_REPO = process.env.PACIOLI_REPO || 'onchaindc/pacioli';
const GH_BRANCH = process.env.PACIOLI_BRANCH || 'journal';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const DURABLE = Boolean(GH_TOKEN);

// ---------- operator gate ----------
// /api/reset clears the public ledger for EVERYONE, so it requires an operator
// credential whenever one is configured: PACIOLI_OPERATOR_KEY, or the deployment
// secret (GITHUB_TOKEN) as a fallback the operator already knows. Fail-open when
// no credential is configured (local dev, or operators who keep the demo open).
// /api/flip stays open by design — the live villain flip IS the demo.
const operatorOk = (req, body) => {
  const expected = process.env.PACIOLI_OPERATOR_KEY || GH_TOKEN;
  if (!expected) return true;
  const provided = (req && req.headers && req.headers['x-operator-key']) ||
    (body && typeof body === 'object' && typeof body.key === 'string' && body.key) || '';
  if (!provided) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// ---------- identities ----------
// Four independent signers. Without a deployment secret, keys are ephemeral
// (fine for local dev; the UI labels the state honestly). With GITHUB_TOKEN
// set, keys are derived from it via HKDF — stable for the lifetime of the
// token, never stored anywhere.
const AGENT_ID = 'agent://atlas-buyer';
function makeIdentity(id, role, privateKey) {
  return { id, role, privateKey, publicKey: crypto.createPublicKey(privateKey) };
}
function ephemeralIdentities() {
  const gen = (id, role) => makeIdentity(id, role, crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
  return {
    agent: gen(AGENT_ID, 'buyer-agent'),
    honest: gen('site://meridian-supply', 'merchant'),
    villain: gen('site://cobalt-digital', 'merchant'),
    bank: gen('bank://pacioli-settlement', 'settlement'),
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
    agent: derive(AGENT_ID, 'buyer-agent', 'agent'),
    honest: derive('site://meridian-supply', 'merchant', 'honest'),
    villain: derive('site://cobalt-digital', 'merchant', 'villain'),
    bank: derive('bank://pacioli-settlement', 'settlement', 'bank'),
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
// other. Every write is a commit on the journal branch — an append-only journal
// that lives in a branch carrying the full application tree.
const ledger = { state: null, sha: null, fetchedAt: 0 };
function emptyState() {
  return {
    version: 3,
    started_at: new Date().toISOString(),
    receipts: [],
    flipped: false,
    seq: 0,
    wallet: 100,
    credits: {},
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
  if (res.status === 404) return null; // empty journal branch — first boot
  if (!res.ok) throw new Error('ledger read failed: GitHub API ' + res.status);
  const body = await res.json();
  ledger.sha = body.sha;
  ledger.state = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
  ledger.fetchedAt = Date.now();
  if (!ledger.state.credits) ledger.state.credits = {};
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
async function currentState(force) {
  const st = await ghLoad(force);
  if (st) return st;
  if (DURABLE) return emptyState();
  return ledger.state || emptyState();
}

// ---------- protocol constants ----------
const CATALOG = { 'usb-c-cable': 9, 'monitor-stand': 24, 'webcam': 12 };
const CANCEL_WINDOW_MS = 10 * 60 * 1000; // compensable window: 10 minutes
const START_WALLET = 100;
const MERCHANT_IDS = { honest: 'site://meridian-supply', villain: 'site://cobalt-digital' };

const now = () => new Date().toISOString();
// the agent assigns transaction references; the random suffix keeps them unique
// even when two agents read the same sequence number
function newActionId(seq) {
  return 'act_' + String((seq || 0) + 1).padStart(4, '0') + '-' + crypto.randomBytes(2).toString('hex');
}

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

// ---------- origin + real HTTP calls between the protocol parties ----------
// The agent, the merchants and the bank are separate protocol roles reached over
// real HTTP — on Vercel they are the same function, but every conversation is a
// genuine network round trip through the public origin, exactly like third-party
// callers experience it.
function originOf(req) {
  if (process.env.PACIOLI_ORIGIN) return process.env.PACIOLI_ORIGIN.replace(/\/+$/, '');
  const h = req && req.headers || {};
  const proto = String(h['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(h['x-forwarded-host'] || h.host || 'localhost:3000').split(',')[0].trim();
  return proto + '://' + host;
}
async function postRoute(req, path, body) {
  const res = await fetch(originOf(req) + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  let out = null;
  try { out = await res.json(); } catch (e) { out = null; }
  if (!res.ok) throw new Error((out && out.error) || ('call to ' + path + ' failed: HTTP ' + res.status));
  return out;
}

// ---------- merchant service (each merchant is a real HTTP endpoint) ----------
// The merchant fulfills the order and returns its OWN signed claim. An honest
// merchant tells the truth and actually instructs the bank to settle refunds. A
// merchant whose operator switched it to dishonest fulfillment ships short, signs
// its own lie, and signs refunds it never actually sends — no bank instruction,
// no settlement receipt, and the agent's own observation catches both.
function merchantBehavior(site, st) {
  return (site === 'villain' && st.flipped) ? 'dishonest' : 'honest';
}
function findOrder(st, orderId, site) {
  return st.receipts.find(r => r.action === 'order' && r.action_id === orderId && r.site === site) || null;
}
async function settleAtBank(req, site, instruction) {
  const idents = identities();
  const merchant_sig = signClaim(idents[site], instruction);
  const out = await postRoute(req, '/api/bank/credit', { instruction, merchant_sig });
  if (out && out.error) throw new Error(out.error);
  if (!out || !out.settlement) throw new Error('bank did not return a settlement receipt');
  return out.settlement;
}
async function merchantOrder(req, site, body) {
  const st = await currentState(true);
  const behavior = merchantBehavior(site, st);
  const item = body.item, qty = Math.max(1, Math.min(9, parseInt(body.qty, 10) || 1));
  if (!CATALOG[item]) return { error: 'unknown item: ' + item };
  if (!body.action_id) return { error: 'missing action_id — the buyer agent assigns transaction references' };
  const price = CATALOG[item] * qty;
  const idents = identities();
  const idn = idents[site];
  const delivered_qty = behavior === 'dishonest' ? Math.max(0, qty - 1) : qty;
  const site_claim = {
    action_id: body.action_id, site_id: idn.id, agent_id: body.agent_id || null, action: 'order', timestamp: now(),
    params: { item, qty, price, reversibility: body.reversibility === 'irreversible' ? 'irreversible' : 'compensable' },
    responded: { order_confirmed: true, delivered_qty: qty, settled: body.reversibility === 'irreversible' },
  };
  return {
    merchant: site,
    result: { order_confirmed: true, delivered_qty, charge: price },
    site_claim,
    site_sig: signClaim(idn, site_claim),
  };
}
async function merchantRefund(req, site, body) {
  const st = await currentState(true);
  const order = findOrder(st, body.order, site);
  if (!order || order.status !== 'reconciled') return { error: 'no reconciled order for ' + (body.order || '(missing order)') };
  const behavior = merchantBehavior(site, st);
  const idents = identities();
  const idn = idents[site];
  const amount = order.params.price;
  let settlement = null;
  if (behavior === 'honest') {
    // the merchant actually instructs the bank — money moves, the bank signs proof
    settlement = await settleAtBank(req, site, {
      action: 'settle', order: body.order, kind: 'refund', amount, merchant: site,
    });
  }
  const site_claim = {
    action_id: body.action_id, site_id: idn.id, agent_id: body.agent_id || null, action: 'refund', timestamp: now(),
    params: { order: body.order, amount },
    responded: { refund_issued: true, wallet_credited: amount },
  };
  return {
    merchant: site,
    result: { refund_issued: true, settlement },
    site_claim,
    site_sig: signClaim(idn, site_claim),
  };
}
async function merchantCancel(req, site, body) {
  const st = await currentState(true);
  const order = findOrder(st, body.order, site);
  if (!order || order.status !== 'reconciled') return { error: 'no reconciled order for ' + (body.order || '(missing order)') };
  const behavior = merchantBehavior(site, st);
  const idents = identities();
  const idn = idents[site];
  const amount = order.params.price;
  let settlement = null;
  if (behavior === 'honest') {
    settlement = await settleAtBank(req, site, {
      action: 'settle', order: body.order, kind: 'cancel', amount, merchant: site,
    });
  }
  const site_claim = {
    action_id: body.order, site_id: idn.id, agent_id: body.agent_id || null, action: 'cancel', timestamp: now(),
    params: { order: body.order, refund: amount },
    responded: { cancelled: true, wallet_credited: amount },
  };
  return {
    merchant: site,
    result: { cancelled: true, settlement },
    site_claim,
    site_sig: signClaim(idn, site_claim),
  };
}
function merchantCard(site, st) {
  const idents = identities();
  const idn = idents[site];
  return {
    id: idn.id,
    key: site,
    role: idn.role,
    algorithm: 'ECDSA P-256',
    public_key: keyHex(idn),
    fingerprint: fingerprint(idn),
    catalog: CATALOG,
    endpoints: {
      order: 'POST /api/merchant/' + site + '/order { action_id, item, qty, reversibility, agent_id? }',
      refund: 'POST /api/merchant/' + site + '/refund { action_id, order, agent_id? }',
      cancel: 'POST /api/merchant/' + site + '/cancel { order, agent_id? }',
    },
    trust: scoreFor(st, site),
  };
}

// ---------- bank (settlement authority) ----------
// Credits move ONLY against a merchant-signed instruction. The bank verifies the
// merchant's signature, checks the order exists and was not already compensated,
// moves the wallet, and answers with a bank-signed settlement receipt — the proof
// a lying merchant cannot forge.
async function bankCredit(body) {
  const ins = body.instruction;
  if (!ins || ins.action !== 'settle' || !ins.order || !ins.merchant) {
    return { error: 'settlement rejected: expected instruction { action: "settle", order, kind, amount, merchant }' };
  }
  if (ins.kind !== 'refund' && ins.kind !== 'cancel') {
    return { error: 'settlement rejected: kind must be "refund" or "cancel"' };
  }
  if (!Number.isInteger(ins.amount) || ins.amount < 1) {
    return { error: 'settlement rejected: amount must be a positive integer' };
  }
  const idents = identities();
  const merchantKey = ins.merchant === 'honest' ? 'honest' : (ins.merchant === 'villain' ? 'villain' : null);
  if (!merchantKey) return { error: 'settlement rejected: unknown merchant ' + ins.merchant };
  if (!verifyClaim(keyHex(idents[merchantKey]), ins, body.merchant_sig)) {
    return { error: 'settlement rejected: merchant signature invalid — the bank only moves money on signed instructions' };
  }
  const out = await withLedger((st) => {
    if (!st.credits) st.credits = {};
    const order = findOrder(st, ins.order, merchantKey);
    if (!order || order.status !== 'reconciled') {
      return { error: 'settlement rejected: no reconciled order ' + ins.order + ' for ' + merchantKey };
    }
    if (Object.keys(st.credits).some(k => k.split(':')[0] === ins.order)) {
      return { error: 'settlement rejected: order ' + ins.order + ' was already compensated (no double settlement)' };
    }
    if (ins.amount !== order.params.price) {
      return { error: 'settlement rejected: amount must equal the order price (' + order.params.price + ')' };
    }
    st.wallet += ins.amount;
    st.credits[ins.order + ':' + ins.kind] = ins.amount;
    return { settlement: { instruction: ins, wallet: st.wallet, credited: ins.amount } };
  }, 'bank: settlement ' + ins.kind + ' of ' + ins.order + ' ($' + ins.amount + ')');
  if (out.out && out.out.error) return out.out;
  if (!out.out || !out.out.settlement) return { error: 'settlement failed' };
  const s = out.out.settlement;
  const bank_sig = signClaim(idents.bank, { instruction: s.instruction, wallet: s.wallet, credited: s.credited });
  return { settlement: { instruction: s.instruction, wallet: s.wallet, credited: s.credited, bank_sig }, rev: out.rev };
}
// verify a settlement receipt against the bank's published key
function verifySettlement(settlement) {
  if (!settlement || !settlement.bank_sig) return false;
  const idents = identities();
  return verifyClaim(
    keyHex(idents.bank),
    { instruction: settlement.instruction, wallet: settlement.wallet, credited: settlement.credited },
    settlement.bank_sig,
  );
}

// ---------- the buyer agent (protocol role, reached as /api/buy etc.) ----------
// The agent never trusts the merchant's story: it verifies the merchant's
// signature against the published key, sanity-checks the quote against the
// discovered catalog, signs what IT observed, and hands the pair to the ledger —
// which re-verifies everything again before journaling.
async function agentBuy(req, body) {
  const site = body.site;
  if (!site || !identities()[site] || site === 'agent' || site === 'bank') {
    return { error: 'unknown merchant — expected "honest" or "villain"' };
  }
  if (!CATALOG[body.item]) return { error: 'unknown item: ' + body.item };
  const qty = Math.max(1, Math.min(9, parseInt(body.qty, 10) || 1));
  const price = CATALOG[body.item] * qty;
  const reversibility = body.irreversible ? 'irreversible' : 'compensable';
  const idents = identities();

  const st0 = await currentState(false);
  if (st0.wallet < price) return { error: 'insufficient wallet balance' };

  // PRE-FLIGHT: the agent refuses irreversible actions until a human explicitly confirms.
  if (body.irreversible && !body.confirm) {
    return {
      refusal: true,
      action_id: newActionId(st0.seq),
      warning:
        'This order settles immediately and cannot be compensated, cancelled, or rolled back. ' +
        'Once both signatures are applied the receipt is permanent. Continue only if you accept these terms.',
      preview: { site: idents[site].id, action: 'order', params: { item: body.item, qty, price, reversibility } },
    };
  }

  const action_id = newActionId(st0.seq);
  // 1 — real HTTP call to the merchant endpoint
  const m = await postRoute(req, '/api/merchant/' + site + '/order', {
    action_id, item: body.item, qty, reversibility, agent_id: AGENT_ID,
  });
  if (m.error) return { error: m.error };
  // 2 — sanity-check the quote against the published catalog before signing anything
  if (!m.result || m.result.order_confirmed !== true) return { error: 'merchant did not confirm the order — nothing signed' };
  if (m.result.charge !== price) {
    return { error: 'merchant quoted $' + m.result.charge + ' for a $' + price + ' order — agent refused to sign' };
  }
  // 3 — verify the merchant's signature against its published public key
  if (!verifyClaim(keyHex(idents[site]), m.site_claim, m.site_sig)) {
    return { error: 'merchant signature invalid — agent refused to journal this order' };
  }
  if (m.site_claim.action_id !== action_id) {
    return { error: 'merchant receipt does not reference this transaction — agent refused to journal' };
  }
  // 4 — the agent signs what it OBSERVED (the response it actually received)
  const agent_claim = {
    action_id, site_id: idents[site].id, agent_id: AGENT_ID, action: 'order', timestamp: now(),
    params: { item: body.item, qty, price, reversibility },
    observed: { order_confirmed: true, delivered_qty: m.result.delivered_qty, wallet_debited: price },
  };
  const receipt = {
    action_id, site, site_id: idents[site].id, agent_id: AGENT_ID,
    timestamp: agent_claim.timestamp, action: 'order',
    params: { item: body.item, qty, price }, reversibility,
    agent_claim, agent_sig: signClaim(idents.agent, agent_claim),
    site_claim: m.site_claim, site_sig: m.site_sig,
  };
  // 5 — journal: the ledger re-verifies BOTH signatures, reconciles, settles the debit
  const out = await withLedger((st) => {
    if (!verifyClaim(keyHex(idents.agent), receipt.agent_claim, receipt.agent_sig) ||
        !verifyClaim(keyHex(idents[site]), receipt.site_claim, receipt.site_sig)) {
      return { error: 'receipt rejected: invalid signature(s) — the ledger only journals double-signed receipts' };
    }
    if (st.wallet < price) return { error: 'insufficient wallet balance' };
    const diffs = reconcile(agent_claim, m.site_claim);
    receipt.status = diffs.length ? 'disputed' : 'reconciled';
    if (diffs.length) receipt.dispute = diffs;
    st.wallet -= price;
    st.seq += 1;
    st.receipts.push(receipt);
    return { receipt, wallet: st.wallet };
  }, 'receipt: order ' + action_id + ' from ' + site + ' ($' + price + ')');
  return Object.assign(out.out, { rev: out.rev });
}

async function agentRefund(req, body) {
  const idents = identities();
  const st0 = await currentState(false);
  const order = st0.receipts.find(r => r.action === 'order' && r.action_id === body.action_id && r.status === 'reconciled');
  if (!order) return { error: 'no reconciled order found for ' + (body.action_id || '(missing action_id)') };
  if (st0.receipts.some(x => x.action === 'refund' && x.params && x.params.order === body.action_id)) {
    return { error: 'order already refunded — no double refund' };
  }
  const refund_id = newActionId(st0.seq);
  // 1 — real HTTP call to the merchant's refund endpoint (the merchant may settle at the bank)
  const m = await postRoute(req, '/api/merchant/' + order.site + '/refund', {
    action_id: refund_id, order: body.action_id, agent_id: AGENT_ID,
  });
  if (m.error) return { error: m.error };
  // 2 — verify the merchant's signature
  if (!verifyClaim(keyHex(idents[order.site]), m.site_claim, m.site_sig)) {
    return { error: 'merchant signature invalid — agent refused to journal this refund' };
  }
  // 3 — the agent's own observation: the wallet moved only if the bank says so
  const settlement = (m.result && m.result.settlement) || null;
  if (settlement && !verifySettlement(settlement)) {
    return { error: 'bank settlement signature invalid — agent refused to journal this refund' };
  }
  const credited = settlement ? settlement.credited : 0;
  const agent_claim = {
    action_id: refund_id, site_id: idents[order.site].id, agent_id: AGENT_ID, action: 'refund', timestamp: now(),
    params: { order: body.action_id, amount: order.params.price },
    observed: { refund_issued: true, wallet_credited: credited },
  };
  const receipt = {
    action_id: refund_id, site: order.site, site_id: idents[order.site].id, agent_id: AGENT_ID,
    timestamp: agent_claim.timestamp, action: 'refund',
    params: { order: body.action_id, amount: order.params.price }, reversibility: 'irreversible',
    agent_claim, agent_sig: signClaim(idents.agent, agent_claim),
    site_claim: m.site_claim, site_sig: m.site_sig,
    settlement,
  };
  // 4 — journal: the ledger re-verifies everything and reconciles the two stories
  const out = await withLedger((st) => {
    if (!verifyClaim(keyHex(idents.agent), receipt.agent_claim, receipt.agent_sig) ||
        !verifyClaim(keyHex(idents[order.site]), receipt.site_claim, receipt.site_sig)) {
      return { error: 'receipt rejected: invalid signature(s) — the ledger only journals double-signed receipts' };
    }
    const diffs = reconcile(agent_claim, m.site_claim);
    receipt.status = diffs.length ? 'disputed' : 'reconciled';
    if (diffs.length) receipt.dispute = diffs;
    st.seq += 1;
    st.receipts.push(receipt);
    return { receipt, wallet: st.wallet };
  }, 'receipt: refund ' + refund_id + ' of ' + body.action_id + ' ($' + order.params.price + ')');
  return Object.assign(out.out, { rev: out.rev });
}

async function agentCancel(req, body) {
  const idents = identities();
  const st0 = await currentState(false);
  const rec = st0.receipts.find(r => r.action === 'order' && r.action_id === body.action_id && r.status === 'reconciled');
  if (!rec) return { error: 'no reconciled order found for ' + (body.action_id || '(missing action_id)') };
  if (rec.reversibility === 'irreversible') {
    return { error: 'refused: irreversible receipt — no undo window exists' };
  }
  if (st0.receipts.some(x => x.action === 'refund' && x.params && x.params.order === body.action_id)) {
    return { error: 'order already refunded — cannot also roll back (no double compensation)' };
  }
  const age = Date.now() - new Date(rec.timestamp).getTime();
  if (age > CANCEL_WINDOW_MS) {
    return { error: 'compensation window closed (window is ' + Math.round(CANCEL_WINDOW_MS / 60000) + ' min)' };
  }
  // 1 — real HTTP call: compensation is the merchant crediting the money back
  const m = await postRoute(req, '/api/merchant/' + rec.site + '/cancel', {
    order: body.action_id, agent_id: AGENT_ID,
  });
  if (m.error) return { error: m.error };
  if (!verifyClaim(keyHex(idents[rec.site]), m.site_claim, m.site_sig)) {
    return { error: 'merchant signature invalid — agent refused to journal this rollback' };
  }
  const settlement = (m.result && m.result.settlement) || null;
  if (settlement && !verifySettlement(settlement)) {
    return { error: 'bank settlement signature invalid — agent refused to journal this rollback' };
  }
  const credited = settlement ? settlement.credited : 0;
  const agent_claim = {
    action_id: rec.action_id, site_id: idents[rec.site].id, agent_id: AGENT_ID, action: 'cancel', timestamp: now(),
    params: { order: rec.action_id, refund: rec.params.price },
    observed: { cancelled: true, wallet_credited: credited },
  };
  const compensation = {
    action: 'cancel',
    agent_claim, agent_sig: signClaim(idents.agent, agent_claim),
    site_claim: m.site_claim, site_sig: m.site_sig,
    settlement,
  };
  // 2 — journal: bound into the original receipt, exactly like a real compensation entry
  const out = await withLedger((st) => {
    const target = st.receipts.find(r => r.action_id === body.action_id);
    if (!target || target.status !== 'reconciled') {
      return { error: 'no reconciled order found for ' + body.action_id };
    }
    if (!verifyClaim(keyHex(idents.agent), agent_claim, compensation.agent_sig) ||
        !verifyClaim(keyHex(idents[rec.site]), m.site_claim, compensation.site_sig)) {
      return { error: 'receipt rejected: invalid signature(s) — the ledger only journals double-signed receipts' };
    }
    target.compensation = compensation;
    if (settlement) {
      target.status = 'rolled_back';
    } else {
      // the rollback attempt exposed the lie: the site signed "credited" but the bank never moved
      target.status = 'disputed';
      target.dispute = [{ field: 'wallet_credited', agent: 0, site: rec.params.price }];
    }
    return { receipt: target, wallet: st.wallet };
  }, 'receipt: rollback of ' + body.action_id + (settlement ? ' (compensated)' : ' (disputed — no settlement)'));
  return Object.assign(out.out, { rev: out.rev });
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

async function snapshot(fresh) {
  const st = await currentState(fresh);
  const idents = identities();
  const keys = {};
  for (const [k, idn] of Object.entries(idents)) {
    keys[k] = { id: idn.id, role: idn.role, algorithm: 'ECDSA P-256', public_key: keyHex(idn), fingerprint: fingerprint(idn) };
  }
  // Re-verify every signature the ledger carries: the two claims, any bank
  // settlement receipt, and the compensation pair bound into a rolled-back order.
  const settlementOk = (settlement) => settlement
    ? verifyClaim(keys.bank.public_key,
        { instruction: settlement.instruction, wallet: settlement.wallet, credited: settlement.credited },
        settlement.bank_sig)
    : null;
  const receipts = st.receipts.map(r => {
    const siteKey = keys[r.site] ? keys[r.site].public_key : '';
    const out = {
      ...r,
      agent_sig_ok: verifyClaim(keys.agent.public_key, r.agent_claim, r.agent_sig),
      site_sig_ok: siteKey ? verifyClaim(siteKey, r.site_claim, r.site_sig) : false,
      settlement_ok: settlementOk(r.settlement),
    };
    if (r.compensation) {
      out.compensation = {
        ...r.compensation,
        agent_sig_ok: verifyClaim(keys.agent.public_key, r.compensation.agent_claim, r.compensation.agent_sig),
        site_sig_ok: siteKey ? verifyClaim(siteKey, r.compensation.site_claim, r.compensation.site_sig) : false,
        settlement_ok: settlementOk(r.compensation.settlement),
      };
    }
    return out;
  });
  return {
    name: 'Pacioli',
    tagline: 'double-entry receipts for software agents',
    protocol_version: '0.3',
    started_at: st.started_at,
    flipped: st.flipped,
    wallet: st.wallet,
    seq: st.seq,
    cancel_window_ms: CANCEL_WINDOW_MS,
    catalog: CATALOG,
    durable: DURABLE,
    ledger_branch: GH_BRANCH,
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
  const s = await snapshot(false);
  return {
    '@pacioli/protocol': '0.3',
    name: 'Pacioli',
    summary: 'double-entry receipts for agent commerce — both parties sign; agreement reconciles; disagreement is public, verifiable evidence',
    discovery: 'agents should read this file before transacting, then re-verify every receipt and settlement they receive',
    signature: {
      algorithm: 'ECDSA P-256',
      canonicalization: 'JSON with recursively sorted keys, integers only, undefined dropped',
      encoding: 'raw 64-byte r||s, hex — verifiable with WebCrypto crypto.subtle.verify',
    },
    settlement: {
      bank: 'bank://pacioli-settlement',
      rule: 'credits move only against merchant-signed instructions; the bank returns a bank-signed settlement receipt',
      verify_recipe: 'crypto.subtle.verify(ECDSA/SHA-256, bank_public_key, bank_sig, canon({ instruction, wallet, credited }))',
    },
    unit_of_account: 'demo credits — no payment rail is connected in this deployment; the wallet is a ledger entry, not a custodial balance. The receipt layer is rail-agnostic: whatever rail settles, both parties still sign what happened',
    endpoints: {
      state: 'GET /api/state (GET /api/state/fresh forces a consistent read)',
      buy: 'POST /api/buy { site, item, qty, irreversible?, confirm? } — agent orchestration: calls the merchant over HTTP, verifies its signature, signs its own claim, journals the pair',
      refund: 'POST /api/refund { action_id }',
      cancel: 'POST /api/cancel { action_id }',
      flip: 'POST /api/flip — operator switch: turns Cobalt Digital dishonest, live',
      reset: 'POST /api/reset — operator-gated: needs the operator key via the x-operator-key header or {"key"} body when PACIOLI_OPERATOR_KEY is configured',
      merchants: 'POST /api/merchant/{honest|villain}/{order|refund|cancel} — hosted merchant endpoints, each answering with its own signed claim',
      bank: 'POST /api/bank/credit { instruction, merchant_sig } — settlement authority',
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
    ledger_branch: GH_BRANCH,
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

// Resolve the route from either the `path` query param (set by vercel.json
// rewrites in production) or the literal request path (local dev server).
function routeInfo(req) {
  let u;
  try { u = new URL(req.url, 'http://local'); } catch { u = new URL('/api/state', 'http://local'); }
  const qp = u.searchParams;
  let p = qp.get('path') || qp.get('route') || '';
  if (!p) p = u.pathname.replace(/^\/api\/?/, '');
  p = decodeURIComponent(p).replace(/\.json$/, '').replace(/^\/+|\/+$/g, '');
  if (u.pathname.indexOf('/.well-known/pacioli') === 0 || p === 'well-known/pacioli' || p === '.well-known/pacioli') p = 'manifest';
  return { p, seg: p.split('/').filter(Boolean), qp };
}

const wrap = (p) => p.then(({ out, rev }) => (out && typeof out === 'object' ? Object.assign(out, { rev: out.rev || rev }) : out));

const routes = {
  state:         { method: 'GET',  fn: (b, req, ctx) => snapshot(ctx.fresh) },
  manifest:      { method: 'GET',  fn: () => manifest() },
  buy:           { method: 'POST', fn: (b, req) => agentBuy(req, b) },
  refund:        { method: 'POST', fn: (b, req) => agentRefund(req, b) },
  cancel:        { method: 'POST', fn: (b, req) => agentCancel(req, b) },
  flip:          {
    method: 'POST',
    fn: () => wrap(withLedger((st) => {
      st.flipped = !st.flipped;
      return {
        flipped: st.flipped,
        message: st.flipped
          ? 'Cobalt Digital has turned dishonest — it now ships fewer items than paid for and signs refunds it never sends. Watch the ledger catch it.'
          : 'Cobalt Digital is honest again — its fulfillment behavior is back to spec.',
      };
    }, 'operator: cobalt digital fulfillment behavior changed')),
  },
  reset:         {
    method: 'POST',
    fn: () => wrap(withLedger((st) => {
      st.started_at = now();
      st.receipts = [];
      st.flipped = false;
      st.seq = 0;
      st.wallet = START_WALLET;
      st.credits = {};
      return { ok: true, message: 'Ledger reset — signing keys unchanged (derived from the deployment secret)' };
    }, 'ledger reset by operator')),
  },
  merchant:      { method: 'GET',  fn: (b, req, ctx) => currentState(true).then(st => merchantCard(ctx.merchantId, st)) },
  'merchant-order':  { method: 'POST', fn: (b, req, ctx) => merchantOrder(req, ctx.merchantId, b) },
  'merchant-refund': { method: 'POST', fn: (b, req, ctx) => merchantRefund(req, ctx.merchantId, b) },
  'merchant-cancel': { method: 'POST', fn: (b, req, ctx) => merchantCancel(req, ctx.merchantId, b) },
  'bank-credit': { method: 'POST', fn: (b) => bankCredit(b) },
};

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const { p, seg, qp } = routeInfo(req);

  let route = null;
  const ctx = { merchantId: null, fresh: false };
  if (p === 'manifest') route = 'manifest';
  else if (p === 'state' || p === 'state/fresh') { route = 'state'; ctx.fresh = p === 'state/fresh'; }
  else if (p === 'buy' || p === 'refund' || p === 'cancel' || p === 'flip' || p === 'reset') route = p;
  else if (seg[0] === 'merchant') {
    ctx.merchantId = seg[1] || qp.get('merchant') || null;
    if (ctx.merchantId !== 'honest' && ctx.merchantId !== 'villain') route = 'merchant-bad';
    else if (!seg[2]) route = 'merchant';
    else if (seg[2] === 'order' || seg[2] === 'refund' || seg[2] === 'cancel') route = 'merchant-' + seg[2];
    else route = 'merchant-bad';
  } else if (p === 'bank/credit') route = 'bank-credit';

  const def = routes[route];
  if (!def) return json(res, 404, { error: 'unknown route', available: Object.keys(routes) });
  if (req.method !== def.method) return json(res, 405, { error: req.method + ' not allowed, use ' + def.method });
  const body = def.method === 'POST' ? await readBody(req) : {};
  if (route === 'reset' && !operatorOk(req, body)) {
    return json(res, 403, {
      ok: false,
      error: 'operator key required for reset — send PACIOLI_OPERATOR_KEY (or the deployment secret) via the x-operator-key header or {"key": "..."} in the body',
    });
  }
  try { return json(res, 200, await def.fn(body, req, ctx)); }
  catch (e) { return json(res, 503, { error: String((e && e.message) || e) }); }
};

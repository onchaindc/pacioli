// ============================================================
//  Pacioli — double-entry receipts for software agents
//  One serverless function, four signing identities, one real networked flow:
//
//    buyer agent  --HTTP-->  merchant endpoint  --HTTP-->  bank
//    (the merchant order hop is PAID: USDC on Base via x402)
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

// ---------- x402 payment rail (real USDC on Base, HTTP-native) ----------
// Merchant order endpoints are PAID API calls: unsigned request → 402 with
// PAYMENT-REQUIRED instructions → the caller signs an EIP-3009 USDC payment →
// the facilitator verifies it → the merchant fulfills → the facilitator
// settles on-chain, and the settlement tx hash is bound into the double-signed
// receipt (re-checkable on basescan by anyone). X402_PAY_TO receives the
// funds; X402_NETWORK is CAIP-2 — 'eip155:84532' Base Sepolia (default) or
// 'eip155:8453' Base mainnet (mainnet also needs X402_FACILITATOR pointed at
// a facilitator that supports it). The buyer agent's EVM key is derived from
// the deployment secret via HKDF, like every protocol identity — never stored.
// Without a deployment secret (local dev) the rail is disabled and the same
// protocol runs on the internal ledger alone.
const X402_PAY_TO = (process.env.X402_PAY_TO || '0xe00ecb51e1ba79731e78d443a90e3ad200107c4b');
const X402_NETWORK = process.env.X402_NETWORK || 'eip155:84532';
const X402_FACILITATOR = process.env.X402_FACILITATOR || 'https://x402.org/facilitator';
const X402_PRICE = process.env.X402_PRICE || '$0.01';
const X402_ENABLED = Boolean(DURABLE) && /^0x[0-9a-fA-F]{40}$/.test(X402_PAY_TO);

// ---------- on-chain top-up rail ----------
// The fiat-free way to fund the wallet: send USDC to the merchant wallet on
// Base Sepolia, post the tx hash, and the ledger verifies the transfer itself
// against the chain. The caller never gets to claim an amount — the ledger
// reads eth_getTransactionReceipt, sums the USDC actually received by
// X402_PAY_TO, dedupes by tx hash and credits the wallet. Open by design:
// crediting the demo wallet requires a real on-chain transfer, so there is
// nothing to forge — works from anywhere, no processor account needed.
const TOPUP_ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'; // USDC on eip155:84532
const TOPUP_RPC = process.env.TOPUP_RPC || 'https://sepolia.base.org';
const TOPUP_RATE = 1000; // credits per 1 USDC — 0.01 USDC ≈ one 9-credit order
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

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

// ---------- x402: the paywall (server side) and the paying agent (client side) ----------
// Server: a merchant order endpoint answers 402 with PAYMENT-REQUIRED until a
// payment header arrives; the facilitator verifies it, the handler runs, and
// settlement happens only after the merchant actually fulfilled the order.
// Client: the buyer agent wraps fetch with an x402 client backed by its
// HKDF-derived EVM key, so its real HTTP merchant calls pay the toll exactly
// like any third-party agent is required to.
let _buyer = null, _paywall = null, _paywallReady = null, _payFetch = null;
function buyerAccount() {
  if (!_buyer) {
    const { privateKeyToAccount } = require('viem/accounts');
    const bytes = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(GH_TOKEN, 'utf8'),
      Buffer.from('pacioli-keys-v1'), Buffer.from('evm-buyer-v1'), 32));
    _buyer = privateKeyToAccount('0x' + bytes.toString('hex'));
  }
  return _buyer;
}
function buyerAddress() { return buyerAccount().address; }
function paywall() {
  if (!X402_ENABLED) return null;
  if (!_paywall) {
    const { HTTPFacilitatorClient, x402ResourceServer, x402HTTPResourceServer } = require('@x402/core/server');
    const { ExactEvmScheme } = require('@x402/evm/exact/server');
    const orderRoute = () => ({
      accepts: [{
        scheme: 'exact',
        price: X402_PRICE,
        network: X402_NETWORK,
        payTo: X402_PAY_TO,
        description: 'Pacioli merchant order — paid USDC settlement, double-signed receipt',
      }],
      description: 'Pacioli merchant order — the merchant fulfills and returns its own signed claim',
      mimeType: 'application/json',
      unpaidResponseBody: () => ({
        contentType: 'application/json',
        body: {
          error: 'payment required',
          rail: 'x402', network: X402_NETWORK, asset: 'USDC', price: X402_PRICE, pay_to: X402_PAY_TO,
          how: 'read the PAYMENT-REQUIRED header, sign the payment with any x402 v2 client, retry with the PAYMENT header; settlement returns in PAYMENT-RESPONSE',
        },
      }),
    });
    _paywall = new x402HTTPResourceServer(
      new x402ResourceServer(new HTTPFacilitatorClient({ url: X402_FACILITATOR }))
        .register(X402_NETWORK, new ExactEvmScheme()),
      { 'POST /api/merchant/honest/order': orderRoute(), 'POST /api/merchant/villain/order': orderRoute() },
    );
  }
  return _paywall;
}
// initialize() fetches the facilitator's supported kinds; the first paid request
// awaits it (cached promise — a failure resets it so the next request retries).
function paywallReady() {
  const pw = paywall();
  if (!pw) return null;
  if (!_paywallReady) {
    _paywallReady = pw.initialize().then(() => pw, (e) => { _paywallReady = null; throw e; });
  }
  return _paywallReady;
}
function payingFetch() {
  if (!X402_ENABLED) return null;
  if (!_payFetch) {
    const { createPublicClient, http } = require('viem');
    const { baseSepolia, base } = require('viem/chains');
    const { toClientEvmSigner } = require('@x402/evm');
    const { ExactEvmScheme } = require('@x402/evm/exact/client');
    const { x402Client, wrapFetchWithPayment } = require('@x402/fetch');
    const chain = X402_NETWORK === 'eip155:8453' ? base : baseSepolia;
    const signer = toClientEvmSigner(buyerAccount(), createPublicClient({ chain, transport: http() }));
    _payFetch = wrapFetchWithPayment(globalThis.fetch,
      new x402Client().register(X402_NETWORK, new ExactEvmScheme(signer)));
  }
  return _payFetch;
}
function paymentEvidence(settle) {
  if (!settle || !settle.success) return null;
  return {
    rail: 'x402', scheme: 'exact', network: settle.network || X402_NETWORK, asset: 'USDC',
    amount: settle.amount || null, tx: settle.transaction || null, payer: settle.payer || null,
  };
}
// The buyer agent's merchant call. With the rail live this is a PAID HTTP call:
// unsigned request → 402 → signed USDC payment → retry → settled response with
// PAYMENT-RESPONSE evidence. Without the rail (local dev) it is the same plain
// call as before.
async function paidMerchantCall(req, site, payload) {
  const pf = payingFetch();
  if (!pf) return { out: await postRoute(req, '/api/merchant/' + site + '/order', payload), payment: null };
  const res = await pf(originOf(req) + '/api/merchant/' + site + '/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let out = null;
  try { out = await res.json(); } catch (e) { out = null; }
  if (!res.ok) throw new Error((out && out.error) || ('paid merchant call failed: HTTP ' + res.status));
  let settle = null;
  const pr = res.headers.get('payment-response');
  if (pr) { try { settle = JSON.parse(Buffer.from(pr, 'base64').toString('utf8')); } catch (e) { settle = null; } }
  return { out, payment: paymentEvidence(settle) };
}
// Paid-route plumbing: 402 → verify → handler → settle (settle only after the
// merchant actually fulfilled, so a failed order never charges the caller).
function adapterFor(req, p) {
  return {
    getHeader: (n) => {
      const v = req.headers[String(n).toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    },
    getMethod: () => 'POST',
    getPath: () => '/api/' + p,
    getUrl: () => req.url,
    getAcceptHeader: () => String(req.headers.accept || ''),
    getUserAgent: () => String(req.headers['user-agent'] || ''),
    getQueryParams: () => Object.fromEntries(new URL(req.url, 'http://pacioli.local').searchParams),
  };
}
async function paidOrder(req, res, body, ctx) {
  let pw = null;
  try { pw = await paywallReady(); }
  catch (e) { return json(res, 503, { error: 'payment rail error: ' + String((e && e.message) || e) }); }
  if (!pw) return json(res, 200, await merchantOrder(req, ctx.merchantId, body));
  const p = routeInfo(req).p;
  const adapter = adapterFor(req, p);
  const httpCtx = { adapter, path: '/api/' + p, method: 'POST' };
  let result;
  try { result = await pw.processHTTPRequest(httpCtx); }
  catch (e) { return json(res, 503, { error: 'payment rail error: ' + String((e && e.message) || e) }); }
  if (result.type === 'payment-error') {
    const r = result.response;
    for (const [k, v] of Object.entries(r.headers || {})) res.setHeader(k, v);
    if (r.isHtml) {
      res.statusCode = r.status;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(String(r.body));
    }
    return json(res, r.status, r.body === undefined ? { error: 'payment required' } : r.body);
  }
  if (result.type === 'no-payment-required') return json(res, 200, await merchantOrder(req, ctx.merchantId, body));
  const out = await merchantOrder(req, ctx.merchantId, body);
  if (out && out.error === undefined) {
    try {
      const settle = await pw.processSettlement(result.paymentPayload, result.paymentRequirements,
        result.declaredExtensions, { request: httpCtx });
      if (settle && settle.success) {
        for (const [k, v] of Object.entries(settle.headers || {})) res.setHeader(k, v);
        out.payment = paymentEvidence(settle);
      } else {
        out.payment_error = (settle && settle.errorReason) || 'settlement failed';
      }
    } catch (e) { out.payment_error = String((e && e.message) || e); }
  }
  return json(res, 200, out);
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

// ---------- on-chain top-up: the wallet funded directly on the chain ----------
async function topupVerify(req, body) {
  const raw = typeof body.tx === 'string' ? body.tx.trim() : '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) {
    return { error: 'expected { tx: "0x…" } — the hash of a transaction that sent USDC to ' + X402_PAY_TO + ' on ' + X402_NETWORK };
  }
  const idents = identities();
  const rpc = async (method, params) => {
    const r = await fetch(TOPUP_RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(String(j.error.message || j.error));
    return j.result;
  };
  let mined, meta;
  try {
    mined = await rpc('eth_getTransactionReceipt', [raw]);
    meta = await rpc('eth_getTransactionByHash', [raw]);
  } catch (e) {
    return { error: 'chain read failed: ' + String((e && e.message) || e) };
  }
  if (!mined) return { error: 'tx not mined on ' + X402_NETWORK + ' yet — nothing to credit (' + raw.slice(0, 14) + '…)' };
  if (mined.status !== '0x1') return { error: 'tx reverted on-chain — the ledger does not credit failed transfers' };
  // trust the chain, not the caller: sum the USDC actually received by the merchant wallet
  let units = 0;
  for (const log of mined.logs) {
    if ((log.address || '').toLowerCase() === TOPUP_ASSET.toLowerCase() &&
        log.topics[0] === TRANSFER_TOPIC &&
        '0x' + (log.topics[2] || '').slice(26) === X402_PAY_TO.toLowerCase()) {
      units += Number(BigInt(log.data));
    }
  }
  if (!units) {
    return { error: 'no USDC transfer to ' + X402_PAY_TO + ' in this tx — the top-up rail only credits USDC sent to the merchant wallet' };
  }
  const credits = Math.floor((units / 1e6) * TOPUP_RATE);
  if (credits < 1) return { error: 'transfer of ' + (units / 1e6) + ' USDC rounds down to 0 credits (rate ' + TOPUP_RATE + '/USDC) — send a little more' };
  const evidence = {
    rail: 'onchain-topup', network: X402_NETWORK, asset: 'USDC', amount: units, rate: TOPUP_RATE,
    tx: raw.toLowerCase(), payer: meta && meta.from ? String(meta.from).toLowerCase() : null,
    verified_by: 'eth_getTransactionReceipt @ ' + TOPUP_RPC,
  };
  const out = await withLedger((st) => {
    if (st.receipts.some(r => (r.payment && r.payment.tx === evidence.tx) || (r.topup && r.topup.tx === evidence.tx))) {
      return { error: 'tx ' + evidence.tx.slice(0, 14) + '… is already journaled — no double credit' };
    }
    st.seq += 1;
    const action_id = newActionId(st.seq);
    st.wallet += credits;
    const claim = {
      action_id, agent_id: AGENT_ID, action: 'topup', timestamp: now(),
      params: { tx: evidence.tx, credits },
      observed: { wallet_credited: credits, usdc_received: units, payment_tx: evidence.tx },
    };
    st.receipts.push({
      action_id, site: 'operator', agent_id: AGENT_ID, timestamp: claim.timestamp, action: 'topup',
      params: { amount: credits }, agent_claim: claim, agent_sig: signClaim(idents.agent, claim),
      topup: evidence, status: 'reconciled',
    });
    return { receipt: st.receipts[st.receipts.length - 1], wallet: st.wallet };
  }, 'receipt: on-chain top-up +' + credits + ' credits (' + (units / 1e6) + ' USDC) ' + evidence.tx.slice(0, 14) + '…');
  if (out.out && out.out.error) return out.out;
  if (!out.out || !out.out.receipt) return { error: 'top-up journaling failed' };
  return Object.assign(out.out, { rev: out.rev });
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
  // 1 — real HTTP call to the merchant endpoint; with the rail live the call is
  // PAID via x402 (402 → signed USDC payment → settled response)
  let m, payment = null;
  try {
    ({ out: m, payment } = await paidMerchantCall(req, site, {
      action_id, item: body.item, qty, reversibility, agent_id: AGENT_ID,
    }));
  } catch (e) {
    return { error: 'merchant order call failed: ' + String((e && e.message) || e) +
      (X402_ENABLED ? ' — funds error? the buyer wallet ' + buyerAddress() + ' needs USDC on ' + X402_NETWORK : '') };
  }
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
  // 4 — the agent signs what it OBSERVED (the response it actually received,
  // including the on-chain settlement of its own payment)
  const agent_claim = {
    action_id, site_id: idents[site].id, agent_id: AGENT_ID, action: 'order', timestamp: now(),
    params: { item: body.item, qty, price, reversibility },
    observed: { order_confirmed: true, delivered_qty: m.result.delivered_qty, wallet_debited: price,
      ...(payment && payment.tx ? { payment_tx: payment.tx } : {}) },
  };
  const receipt = {
    action_id, site, site_id: idents[site].id, agent_id: AGENT_ID,
    timestamp: agent_claim.timestamp, action: 'order',
    params: { item: body.item, qty, price }, reversibility,
    agent_claim, agent_sig: signClaim(idents.agent, agent_claim),
    site_claim: m.site_claim, site_sig: m.site_sig,
  };
  if (payment) receipt.payment = payment;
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
    payment: {
      rail: 'x402',
      version: 2,
      enabled: X402_ENABLED,
      network: X402_NETWORK,
      asset: 'USDC',
      price: X402_PRICE,
      pay_to: X402_PAY_TO,
      facilitator: X402_FACILITATOR,
      protected_endpoints: ['POST /api/merchant/honest/order', 'POST /api/merchant/villain/order'],
      flow: 'POST without payment → 402 + PAYMENT-REQUIRED → sign with any x402 v2 client → retry with the PAYMENT header → settled on-chain; the settlement tx hash returns in PAYMENT-RESPONSE and is bound into the double-signed receipt',
    },
    topup: {
      rail: 'onchain-topup',
      network: X402_NETWORK,
      asset: 'USDC',
      pay_to: X402_PAY_TO,
      rate: TOPUP_RATE + ' credits per USDC',
      flow: 'send USDC to pay_to on ' + X402_NETWORK + ' → POST /api/topup { tx } → the ledger reads the tx receipt from the chain, sums the USDC received by pay_to, dedupes by tx hash and credits the wallet — no processor, no account, no operator key',
    },
    endpoints: {
      state: 'GET /api/state (GET /api/state/fresh forces a consistent read)',
      buy: 'POST /api/buy { site, item, qty, irreversible?, confirm? } — agent orchestration: calls the merchant over HTTP, verifies its signature, signs its own claim, journals the pair',
      refund: 'POST /api/refund { action_id }',
      cancel: 'POST /api/cancel { action_id }',
      flip: 'POST /api/flip — operator switch: turns Cobalt Digital dishonest, live',
      reset: 'POST /api/reset — operator-gated: needs the operator key via the x-operator-key header or {"key"} body when PACIOLI_OPERATOR_KEY is configured',
      merchants: 'POST /api/merchant/{honest|villain}/{order|refund|cancel} — hosted merchant endpoints, each answering with its own signed claim; order endpoints are x402-gated when the payment rail is enabled',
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
  try { p = decodeURIComponent(p); } catch { /* malformed percent-encoding must not crash the function */ }
  p = p.replace(/\.json$/, '').replace(/^\/+|\/+$/g, '');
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
  topup: { method: 'POST', fn: (b, req) => topupVerify(req, b) },
};

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-operator-key, PAYMENT, PAYMENT-SIGNATURE, X-PAYMENT');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const { p, seg, qp } = routeInfo(req);

  let route = null;
  const ctx = { merchantId: null, fresh: false };
  if (p === 'manifest') route = 'manifest';
  else if (p === 'state' || p === 'state/fresh') { route = 'state'; ctx.fresh = p === 'state/fresh'; }
  else if (p === 'buy' || p === 'refund' || p === 'cancel' || p === 'flip' || p === 'reset' || p === 'topup') route = p;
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
  if (route === 'merchant-order') return paidOrder(req, res, body, ctx);
  if (route === 'reset' && !operatorOk(req, body)) {
    return json(res, 403, {
      ok: false,
      error: 'operator key required for reset — send PACIOLI_OPERATOR_KEY (or the deployment secret) via the x-operator-key header or {"key": "..."} in the body',
    });
  }
  try { return json(res, 200, await def.fn(body, req, ctx)); }
  catch (e) { return json(res, 503, { error: String((e && e.message) || e) }); }
};

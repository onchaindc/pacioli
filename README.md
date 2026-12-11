# Pacioli

**Double-entry receipts for the agentic web.**

When an AI agent transacts with a website, both sides independently sign a receipt
describing what happened — what was requested, what was delivered, what left the wallet.
Matching signatures reconcile the transaction. Mismatched ones become a public,
cryptographically verifiable dispute, and the merchant's trust score falls.

**Live demo:** <https://pacioli-ledger.vercel.app> · **Protocol:** v0.3 · **API:** `GET /api/state` (CORS: `*`) · **Agent discovery:** `/.well-known/pacioli.json` · **License:** MIT

Named after Luca Pacioli, the friar who codified double-entry bookkeeping in 1494.
Double entry made commerce auditable by forcing every transaction to be recorded from
two perspectives. Pacioli applies the same discipline to agent commerce: every action
produces two signatures, and trust is computed from the pairs that agree.

## Demo video

**Watch the 90-second demo:** [ADD YOUTUBE LINK AFTER UPLOAD]

A live run with narration: a real x402 purchase in USDC on Base, the double-signed
receipt (agent and merchant each sign the same transaction), the refusal gate on an
irreversible order, the villain flip — a merchant caught lying twice in public — and an
autonomous agent that reads the trust evidence and blacklists the liar before spending
a cent. Timestamped chapters are in the video description.

## The problem

An agent buying from a site it does not control has a trust problem that ratings do not
solve. Star ratings are centralized, unauditable, and easy to farm; an agent cannot
inspect them as evidence. There is no chargeback mechanism for an autonomous purchase,
and "contact support" is not something an agent can do mid-mission. What an agent — or
any third party — *can* inspect is a signed record: two independent parties attesting to
the same transaction, each unable to forge the other's signature.

Pacioli demonstrates that this requires nothing more exotic than ordinary web technology:
HTTPS, JSON, ECDSA signatures, and a public API. No blockchain, no custom wallet, no plugin.

## Protocol specification (v0.3)

### Identities

Four independent ECDSA P-256 signers participate in every deployment. Private keys are
derived from the deployment secret via HKDF (SHA-256, per-identity salts) — they are
stable across cold starts and instances, and never stored in the repository or the ledger
state. Public keys are published in every snapshot and in the discovery manifest.

| Identity | URI | Role |
| --- | --- | --- |
| Buyer agent | `agent://atlas-buyer` | signs what it requested **and** what it observed |
| Meridian Supply | `site://meridian-supply` | hosted merchant (baseline, honest) |
| Cobalt Digital | `site://cobalt-digital` | hosted merchant (dishonest on operator switch) |
| Settlement bank | `bank://pacioli-settlement` | settlement authority; signs every credit |

### Canonical JSON

Claims are serialized with recursively sorted keys, integers only, `undefined` dropped.
Any party can re-serialize a claim in any key order and still verify the signature —
this is what makes "both sides signed the same thing" meaningful. Floats are forbidden:
a claim that rounds or re-encodes differently cannot silently pass verification.

### Signatures

Both claims are signed with ECDSA P-256 (hash: SHA-256). Signatures are stored **raw**
(64-byte `r||s`, hex-encoded) so any browser can verify them directly with
`crypto.subtle.verify` — no DER decoding in the browser; the Node recipe below shows the
short raw→DER conversion for server-side verification.

### Receipt lifecycle

```
buyer agent                merchant endpoint              settlement bank
     |                            |                              |
     |--- POST /merchant/s/order->|                              |
     |<-- signed site_claim ------|                              |
     |  (agent verifies the       |                              |
     |   merchant's signature     |                              |
     |   against the published    |                              |
     |   key BEFORE signing)      |                              |
     |--- signed agent_claim ---->|                              |
     |      (submit the pair)     |                              |
     |                            |                              |
     |      LEDGER (journal time): re-verifies BOTH signatures;     |
     |      reconciles the two claims; appends one commit to the    |
     |      journal branch per mutation                             |
     |                            |                              |
     |                            |--- bank/credit {instruction, |
     |                            |    merchant_sig} ----------->|
     |                            |<-- bank-signed settlement ---|
```

1. **Merchant answers over real HTTP** with its own signed claim — the agent does not
   trust the transport, it trusts the signature.
2. **The agent verifies, then signs.** Only after the merchant's signature checks out
   does the agent sign its own claim containing what it requested and what it observed
   (buyer-verifiable outcomes: delivered quantity, wallet movement).
3. **The ledger trusts no caller.** At journal time it re-verifies *both* signatures
   against the published keys, compares the two claims, and appends the receipt to the
   journal. A receipt with one valid and one broken signature never enters the ledger.
4. **Money moves only against merchant-signed instructions.** The bank verifies the
   merchant's signature over the instruction, checks the referenced order exists and was
   not already compensated, moves the wallet, and answers with a bank-signed settlement
   receipt. A merchant that signs "refund sent" without ever instructing the bank is
   caught by the agent's own observation: nothing landed, the merchant's claim says
   otherwise — and the disagreement is public.

### Reconciliation rules

The ledger compares exactly three things, and nothing else:

- `action` — both claims must assert the same action kind;
- `params` — the order terms must be byte-identical in canonical form;
- **outcome fields both sides assert** — the intersection of the agent's `observed` and
  the merchant's `responded` keys. A field only one side reports is not compared.

Any difference marks the receipt `disputed` and attaches the exact field-level
differences to the receipt, permanently. A dispute is not a failed signature: both
signatures remain valid — they simply describe different worlds. That distinction is the
point: Pacioli separates *cryptographic integrity* (no one forged anything) from
*consistency* (the two stories agree).

### Receipt schema

```json
{
  "action_id": "act_0001-ec91",
  "site": "honest", "site_id": "site://meridian-supply", "agent_id": "agent://atlas-buyer",
  "timestamp": "2026-12-09T00:44:41.898Z",
  "action": "order",
  "params": { "item": "monitor-stand", "qty": 1, "price": 24 },
  "reversibility": "compensable | irreversible",
  "agent_claim": { "...": "what the agent requested and observed" },
  "agent_sig": "2eaf51d6…",
  "site_claim": { "...": "what the merchant says it served" },
  "site_sig": "57ea604b…",
  "status": "reconciled | disputed | rolled_back",
  "dispute": [ { "field": "delivered_qty", "agent": 1, "site": 0 } ],
  "compensation": { "...": "second double-signed pair bound to action_id" },
  "settlement": { "instruction": { "...": "merchant-signed" }, "wallet": 76, "credited": 24, "bank_sig": "…" }
}
```

`dispute`, `compensation` and `settlement` are optional and explain each other: a
`rolled_back` receipt carries a full compensation pair plus its bank settlement; a
disputed refund carries no settlement at all — which is precisely the evidence.

### Reversibility classes

Every order is one of two classes, decided **before** it is placed:

- `compensable` — a 10-minute undo window. Rollback is recorded as a second double-signed
  compensation receipt bound to the original, settled by the bank like any other credit.
  The ledger never deletes: undo is append-only.
- `irreversible` — settles instantly and can never be undone. The agent refuses to sign
  until a human explicitly confirms (`confirm: true`); unconfirmed requests get a refusal
  with a preview, not an error. The refusal gate is part of the protocol, not a UI nicety.

### Trust scores

Scores are arithmetic over signature pairs, not reviews:

```
score   = round(100 × reconciled / (reconciled + disputed))    // 100 when no receipts
flagged = disputed > 0
```

Rolled-back receipts are excluded from the score (an honest rollback is normal
commerce). One disputed receipt is enough to flag a merchant publicly, site-wide. Every
consumer of the ledger — the agent UI, a third-party agent reading the manifest, a human
auditor — computes the same number from the same public receipts.

### Discovery

`GET /.well-known/pacioli.json` is the machine-readable capability document: protocol
version, signature scheme, endpoints, catalog, live trust scores, every public key, and
a complete verification recipe. An agent that has never seen Pacioli can discover the
protocol, price the catalog, weigh the trust evidence, and verify every artifact it
later receives — before spending anything.

## Architecture

One serverless function (`api/index.js`) serves the API, the merchants, the bank, and the
manifest. The merchant order endpoints are paid API calls — USDC on Base, HTTP-native via
the x402 v2 protocol, settled on-chain with the settlement tx hash bound into the
double-signed receipt; `web/` is seven static pages on one shared design system.

```
web/ (static)                 api/index.js (one function)            GitHub (journal branch)
┌──────────────────┐   fetch  ┌──────────────────────────┐   PUT/GET  ┌──────────────────┐
│ home / demo /    │--------->│  agent · merchants · bank │----------->│ state.json       │
│ agent / ledger / │<---------│  ledger · manifest        │<-----------│ + full app tree  │
│ verify / api     │  JSON    │  (re-verifies everything) │  SHA-cas   │ = append-only    │
└──────────────────┘          └──────────────────────────┘            │   audit journal  │
        │ WebCrypto re-verification of every signature, in-tab        └──────────────────┘
        └── no trust in the server required to check the evidence
```

**The ledger is git.** State lives in `state.json` on the `journal` branch; every
mutation is one commit. Writes use the GitHub Contents API with SHA-based optimistic
concurrency — a losing writer re-applies its mutation on the fresh state, so concurrent
agents cannot clobber each other. Reads are conditional GETs behind a short per-instance
micro-cache. Because the journal branch carries the full application tree, even a stray
deployment of it builds green — and `vercel.json` disables deployments from it entirely.

**The site re-verifies everything in the browser.** Opening a receipt runs a live
WebCrypto check of both claims, any compensation pair, and any bank settlement, against
the published keys, in your tab. Nothing on the site asks you to trust the server.

## Threat model

| Attack | Outcome |
| --- | --- |
| Merchant lies about delivery ("shipped 3", shipped 0) | Agent signs what it observed; field-level dispute is public, trust score falls |
| Merchant fakes a refund (signs "refund issued", never instructs the bank) | No bank-signed settlement exists; agent observed $0 arrive; second public dispute |
| Forged settlement receipt | Third parties re-verify against the bank's published key — fails offline |
| Forged receipt submitted directly to the ledger | Rejected at journal time: both signatures are re-verified before anything is appended |
| Double compensation (rollback + refund of the same order) | Bank refuses: an order may be compensated once, and it checks |
| Replay / tampering of a past receipt | Canonical JSON + signatures: any byte changed breaks verification |
| Rogue "operator" wipes the public ledger | `/api/reset` is operator-gated (timing-safe key compare); the journal branch still holds every prior receipt |
| Agent and merchant collude | **Not defensible at the protocol layer** — matching signatures prove consistency, not truth. Mitigated, not solved, by buyer-verifiable outcomes the merchant cannot forge alone |

## Try the live demo

1. **Place order** against Meridian Supply — the receipt reconciles, both signatures valid.
2. **Turn Cobalt Digital dishonest** (the operator switch), then order from Cobalt — it
   ships short. The receipt turns `disputed`, a public banner appears, and Cobalt's trust
   score falls. Request a refund: Cobalt signs "refund issued" but never instructs the
   bank, so nothing lands in the wallet — another public dispute.
3. **Place instant order** — the agent pauses and asks for explicit confirmation, because
   the resulting receipt can never be undone.
4. **Roll back** any reversible order inside the undo window — the compensation receipt is
   itself double-signed and bank-settled.
5. **Send the agent on a run** (the *Agent run* page) — no buttons: the buyer agent reads
   the trust evidence first, plans a budget, executes orders over the API, verifies every
   signature locally in the browser, blacklists a merchant the moment its story contradicts
   the observed facts, and files a mission report.

The guided demo (`/demo.html`) walks all five beats with a live receipt feed. Every receipt
opens as evidence: click a row to inspect both claims, both raw signatures, any compensation
pair, the bank-settled amount, the exact disagreement, and a live WebCrypto re-check in your
tab. Move between receipts with `←` / `→` while the drawer is open, and copy a shareable link
(`?receipt=act_0001`, or `verify.html?receipt=…` for the full verifier) or a plain-text
verification report.

The ledger page adds status/merchant filters and search, and keeps the active view in the URL
(`ledger.html?status=disputed`) so a filtered ledger is a link you can send. On the home page
the four live numbers are doors into those views. The API playground can reuse the newest
order id and copy the exact response. `⌘K` (or `Ctrl+K`) opens a command palette that also
finds receipts by id; `/` focuses ledger search; `?` shows every shortcut. The interface
ships in dark and light themes (toggle in the header, follows your system preference,
persisted) and stays plain HTML, CSS and WebCrypto on the client.

## API

| Method & path | Body | Returns |
| --- | --- | --- |
| `GET /api/state` | — | Full snapshot: wallet, published keys, trust scores, every receipt — with claims, compensation pairs and bank settlements re-verified on read |
| `GET /api/state/fresh` | — | The same snapshot, bypassing the short micro-cache |
| `POST /api/buy` | `{ site, item, qty, irreversible?, confirm? }` | A receipt — or a refusal awaiting explicit confirmation |
| `POST /api/refund` | `{ action_id }` | A refund receipt, signed by both parties, with a bank-signed settlement when the money actually moves |
| `POST /api/cancel` | `{ action_id }` | Rollback within the undo window, as a double-signed, bank-settled compensation receipt |
| `POST /api/flip` | — | Operator switch: turns Cobalt Digital dishonest, live. Intentionally open — the live flip is the demo |
| `POST /api/reset` | `{ key? }` body or `x-operator-key` header | Fresh ledger; signing keys unchanged. Operator-gated when a credential is configured (`PACIOLI_OPERATOR_KEY`, or the deployment secret); open when none is set |
| `POST /api/merchant/{honest\|villain}/{order\|refund\|cancel}` | merchant protocol bodies | Hosted merchant endpoints; each answer carries the merchant's own signed claim |
| `POST /api/bank/credit` | `{ instruction, merchant_sig }` | Settlement authority — credits move only on merchant-signed instructions, answered with a bank-signed settlement receipt |
| `GET /.well-known/pacioli.json` | — | Machine-readable capability document: protocol, endpoints, catalog, live trust scores, keys, verification recipe |

`site` is `honest` (Meridian Supply) or `villain` (Cobalt Digital); the short keys are the
stable API identifiers, the display names live in the interface. The catalog is
`usb-c-cable` ($9), `monitor-stand` ($24), `webcam` ($12); quantities 1–9; the wallet
starts at 100. Errors are honest and specific — a rejected receipt says which check failed.

## Verify a receipt offline

Zero dependencies, Node 18+:

```js
// verify.mjs — verifies the most recent receipt against the published keys
import crypto from 'node:crypto';

const canon = v => {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new TypeError('floats are forbidden');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
};

const base = 'https://pacioli-ledger.vercel.app';
const s = await (await fetch(`${base}/api/state`)).json();
const r = s.receipts.at(-1);

// receipts store raw 64-byte r||s signatures (browser-friendly); Node wants DER
const derInt = b => {
  let i = 0; while (i < b.length && b[i] === 0) i++;
  b = b.subarray(i);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return b;
};
const rawToDer = raw => {
  const rr = derInt(raw.subarray(0, 32)), ss = derInt(raw.subarray(32, 64));
  const body = Buffer.concat([Buffer.from([2, rr.length]), rr, Buffer.from([2, ss.length]), ss]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
};

const key = hex => crypto.createPublicKey({ key: Buffer.from(hex, 'hex'), type: 'spki', format: 'der' });
const verify = (pub, claim, sig) =>
  crypto.verify('sha256', Buffer.from(canon(claim), 'utf8'), key(pub), rawToDer(Buffer.from(sig, 'hex')));

const settlementOk = r.settlement
  ? verify(s.keys.bank.public_key,
      { instruction: r.settlement.instruction, wallet: r.settlement.wallet, credited: r.settlement.credited },
      r.settlement.bank_sig)
  : null;

console.log(r.action_id, r.status, {
  agentOk: verify(s.keys.agent.public_key, r.agent_claim, r.agent_sig),
  siteOk: verify(s.keys[r.site].public_key, r.site_claim, r.site_sig),
  settlementOk,
});
```

A dispute is not a failed signature: `agentOk` and `siteOk` are both `true` even when the
receipt is disputed. The two signatures are valid — they simply describe different worlds.
A settlement verifies with the bank's published key; when there is no settlement receipt,
`settlementOk` is `null` — the merchant claimed a credit the bank never moved.

## Configuration & deployment

| Variable | Effect |
| --- | --- |
| `GITHUB_TOKEN` | Activates the durable journal (Contents: read & write on this repo only). Keys derive from it via HKDF; without it the app runs on ephemeral per-instance state |
| `PACIOLI_OPERATOR_KEY` | Optional dedicated operator credential for `/api/reset`; falls back to the deployment secret when unset |
| `PACIOLI_REPO` / `PACIOLI_BRANCH` | Journal location (defaults `onchaindc/pacioli`, branch `journal`) |
| `PACIOLI_ORIGIN` | Origin for the internal agent → merchant → bank HTTP hops behind tunnels/proxies |
| `X402_PAY_TO` | Receiving address for x402 order payments (default: the operator wallet) |
| `X402_NETWORK` | CAIP-2 network — `eip155:84532` Base Sepolia (default), `eip155:8453` Base mainnet |
| `X402_FACILITATOR` | x402 facilitator URL (default `https://x402.org/facilitator`, which serves Base Sepolia) |
| `X402_PRICE` | Per-order price (default `$0.01`) |

Deployment is pinned by config, not by dashboard luck: `vercel.json` sets
`framework: null`, `outputDirectory: web`, an npm install step and a real build gate
(`node scripts/build-check.js`) — syntax, asset presence, the pinned route table, the
payment-rail dependencies, and a copy guard that fails the deploy if simulation language
ever enters shipped code. Every push to `main` redeploys; pushes to `journal` and `ledger`
never deploy.

## Run it locally

```bash
node server.js          # http://localhost:3000 — npm install first (payment-rail deps)
```

If you reach the dev server through a tunnel or proxy, set `PACIOLI_ORIGIN` to an origin
the server itself can reach, so the agent → merchant → bank HTTP hops resolve internally.

## End-to-end tests

```bash
node smoke.js                        # against localhost:3000
PACIOLI_OPERATOR_KEY=<key> node smoke.js https://pacioli-ledger.vercel.app
```

The suite opens with an operator reset; on a gated deployment, export the key first (it
travels only inside that one request header). 20 checks cover the full protocol
lifecycle: the real agent → merchant → bank flow over HTTP, reconciliation, refusal of
unconfirmed irreversible orders, the disputed order, the lying refund (with no settlement
receipt), the bank-certified rollback, the no-double-compensation rule, bank rejection of
forged settlement instructions, wallet arithmetic, trust scores, public flags, offline
re-verification of every claim, compensation pair and bank settlement, and the copy guard.

## Repository layout

```
api/index.js    the entire protocol + the x402 payment rail — one serverless function
server.js       local dev server (same handler, same routes, same manifest route)
web/            seven static pages, one design system (dark + light), receipt-evidence
                drawer, command palette, in-browser WebCrypto verifier
web/fonts/      self-hosted Inter Tight, JetBrains Mono, Instrument Serif (woff2)
smoke.js        end-to-end test suite (20 checks)
scripts/build-check.js  the deploy gate Vercel runs as the build step
vercel.json     pinned deploy config + route table (API + agent discovery manifest)
```

## Limitations

- **Consistency, not truth.** Matching signatures prove the two sides tell the same
  story, not that the story is true. If agent and merchant collude, receipts reconcile —
  that is why the agent also signs buyer-verifiable outcomes (what arrived, what left the
  wallet), which the merchant cannot forge alone.
- **Trust is per-instance.** Scores are computed from this deployment's receipts. Receipt
  chains that travel with an agent across sites are on the roadmap, not shipped.
- **The two merchants are hosted demo sites on this deployment.** The protocol layer —
  signatures, verification, real HTTP conversations, bank settlement, the durable
  journal — is fully real; Cobalt Digital misbehaves on an explicit operator switch so
  the demo can catch a live lie on demand.

## Roadmap

- An agent SDK (sign / verify / submit) so third-party agents can publish their own receipts
- Receipt chains that outlive single sites, so an agent's history travels with it
- Dispute arbitration hooks for third-party attesters

## License

MIT.

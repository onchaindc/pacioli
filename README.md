# Pacioli

**Double-entry receipts for software agents.**

When an AI agent transacts with a website, both sides independently sign a receipt
describing what happened — what was requested, what was delivered, what left the wallet.
Matching signatures reconcile the transaction. Mismatched ones become a public,
cryptographically verifiable dispute, and the merchant's trust score falls.

**Live demo:** <https://pacioli-rosy.vercel.app> · **API:** `GET /api/state` (CORS: `*`) · **Agent discovery:** `/.well-known/pacioli.json`

Named after Luca Pacioli, the friar who codified double-entry bookkeeping in 1494.
Double entry made commerce auditable by forcing every transaction to be recorded from
two perspectives. Pacioli applies the same discipline to agent commerce: every action
produces two signatures, and trust is computed from the pairs that agree.

## Why

An agent buying from a site it does not control has a trust problem that ratings do not
solve. Star ratings are centralized, unauditable, and easy to farm; an agent cannot
inspect them as evidence. What an agent — or any third party — can inspect is a signed
record: two independent parties attesting to the same transaction, each unable to forge
the other's signature.

Pacioli demonstrates that this needs nothing more exotic than ordinary web technology:
HTTPS, JSON, ECDSA signatures, and a public API. No blockchain, no custom wallet, no plugin.

## How it works

1. **Canonical JSON.** Claims are serialized with recursively sorted keys, integers only,
   undefined dropped. Any party can re-serialize a claim in any key order and still verify
   the signature — this is what makes "both sides signed the same thing" meaningful.
2. **Two signatures.** The buyer agent signs a claim containing what it requested *and*
   what it observed (buyer-verifiable outcomes: delivered quantity, wallet movement). The
   merchant signs what it claims it served. Both are ECDSA P-256 signatures over the
   canonical form, stored raw (64-byte r||s) so any browser can verify them with WebCrypto.
3. **Real networked parties.** The buyer agent calls each merchant over real HTTP
   (`POST /api/merchant/{site}/order|refund|cancel`), verifies the merchant's signature
   against its published key, and only then signs what it observed. The ledger re-verifies
   BOTH signatures again at journal time — it trusts no caller, not even the agent.
4. **Bank settlement.** Credits move only against merchant-signed instructions
   (`POST /api/bank/credit { instruction, merchant_sig }`). The bank checks the order,
   blocks double compensation, moves the wallet, and answers with a bank-signed settlement
   receipt. A merchant that signs “refund sent” without ever instructing the bank is caught
   by the agent's own observation: nothing landed, the merchant's claim says otherwise — dispute.
5. **Reconciliation.** The ledger compares the outcome fields both sides assert. Agreement
   marks the receipt `reconciled`; disagreement marks it `disputed` and attaches the exact
   field-level differences to the receipt, permanently.
6. **Public keys.** Every signing identity — agent, both merchants, the settlement bank —
   publishes its ECDSA public key on the site and via `GET /api/state`. Any receipt or
   settlement can be re-verified offline, forever.
7. **Reversibility classes.** Every order is either `compensable` (a 10-minute undo window;
   rollback is recorded as a second double-signed compensation receipt bound to the original)
   or `irreversible` (settles instantly; the agent refuses to sign until a human explicitly
   confirms, via `confirm: true`).

## Try the live demo

1. **Place order** against Meridian Supply — the receipt reconciles, both signatures valid.
2. **Turn Cobalt Digital dishonest** (the operator switch), then order from Cobalt — it
   ships short. The receipt turns up `disputed`, a public banner appears, and Cobalt's
   trust score falls. Request a refund: Cobalt signs “refund issued” but never instructs
   the bank, so nothing lands in the wallet — another public dispute.
3. **Place instant order** — the agent pauses and asks for explicit confirmation, because
   the resulting receipt can never be undone.
4. **Roll back** any reversible order inside the undo window — the compensation receipt is
   itself double-signed.
5. **Send the agent on a run** (the *Agent run* page) — no buttons: the buyer agent reads the
   trust evidence first, plans a budget, executes orders over the API, verifies every
   signature locally in the browser, blacklists a merchant the moment its story contradicts
   the observed facts, and files a mission report.

Every receipt on the site opens as evidence: click a row to inspect both claims, both raw
signatures, any compensation pair, the bank-settled amount, the exact disagreement, and a
live WebCrypto re-check in your tab. Receipt links are shareable (`?receipt=act_0001`).
The ledger page adds status/merchant filters and search; the API page includes a real request
playground. `⌘K` (or `Ctrl+K`) opens a command palette anywhere.

## API

| Method & path | Body | Returns |
| --- | --- | --- |
| `GET /api/state` | — | Full snapshot: wallet, published keys, trust scores, every receipt — with claims, compensation pairs and bank settlements re-verified on read |
| `GET /api/state/fresh` | — | The same snapshot, bypassing the short micro-cache |
| `POST /api/buy` | `{ site, item, qty, irreversible?, confirm? }` | A receipt — or a refusal awaiting explicit confirmation |
| `POST /api/refund` | `{ action_id }` | A refund receipt, signed by both parties, with a bank-signed settlement when the money actually moves |
| `POST /api/cancel` | `{ action_id }` | Rollback within the undo window, as a double-signed, bank-settled compensation receipt |
| `POST /api/flip` | — | Operator switch: turns Cobalt Digital dishonest, live |
| `POST /api/reset` | `{ key? }` body or `x-operator-key` header | Fresh ledger; signing keys unchanged. Operator-gated: requires the operator key (`PACIOLI_OPERATOR_KEY`, or the deployment secret) when one is configured; open when no credential is set |
| `POST /api/merchant/{honest\|villain}/{order\|refund\|cancel}` | merchant protocol bodies | Hosted merchant endpoints; each answer carries the merchant's own signed claim |
| `POST /api/bank/credit` | `{ instruction, merchant_sig }` | Settlement authority — credits move only on merchant-signed instructions, answered with a bank-signed settlement receipt |
| `GET /.well-known/pacioli.json` | — | Machine-readable capability document: protocol, endpoints, catalog, live trust scores, keys, verification recipe |

`site` is `honest` (Meridian Supply) or `villain` (Cobalt Digital); the short keys are the
stable API identifiers, the display names live in the interface. The catalog is
`usb-c-cable` ($9), `monitor-stand` ($24), `webcam` ($12).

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

const base = 'https://pacioli-rosy.vercel.app';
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

## Durable ledger

The ledger is **not** in-memory: state lives in `state.json` on the `journal` branch of this
repository, and every mutation is one commit to that branch — the git history is the
append-only audit journal. Writes use the GitHub contents API with SHA-based optimistic
concurrency (a losing writer re-applies its mutation on the fresh state), and reads are
conditional GETs with a short per-instance micro-cache. The journal branch carries the full
application tree (not just the state file), so even a stray deployment of it builds green —
and `vercel.json` disables deployments from it entirely (`git.deploymentEnabled`).

Signing keys are derived deterministically from the deployment secret with HKDF
(SHA-256, per-identity salts) — no private key is ever stored in the repository or the
ledger state. Because the keys are a pure function of the secret, they are identical on
every cold start and every instance; rotating the secret rotates the demo keys.

**Activation (one environment variable).** Without it the app runs on ephemeral per-instance
state and reports `durable: false` in every snapshot and in the site footer. To persist:

1. Create a fine-grained personal access token with **Contents: read & write** on
   `onchaindc/pacioli` only (nothing else).
2. Add it to the Vercel project as `GITHUB_TOKEN` (all environments).
3. Redeploy. The footer switches to *persistent ledger · rev …*, and receipts survive
   cold starts, redeploys and instances.

## Run it locally

```bash
node server.js          # http://localhost:3000 — no dependencies to install
```

If you reach the dev server through a tunnel or proxy, set `PACIOLI_ORIGIN` to an origin the
server itself can reach (for example `PACIOLI_ORIGIN=http://127.0.0.1:3000`), so the
agent → merchant → bank HTTP hops resolve inside the deployment.

## End-to-end tests

```bash
node smoke.js                        # against localhost:3000
node smoke.js https://pacioli-rosy.vercel.app   # against the live deployment
```

The suite opens with an operator reset. On the live deployment `/api/reset` is
operator-gated, so export the key first (it never leaves your machine except
inside that one request header):

```bash
PACIOLI_OPERATOR_KEY=<operator key> node smoke.js https://pacioli-rosy.vercel.app
```

20 checks cover the full protocol lifecycle: the real agent → merchant → bank flow over
HTTP, reconciliation, refusal of unconfirmed irreversible orders, the disputed order, the
lying refund (with no settlement receipt), the bank-certified rollback, the
no-double-compensation rule, bank rejection of forged settlement instructions, wallet
arithmetic, trust scores, public flags, offline re-verification of every claim, compensation
pair and bank settlement, and a copy guard that keeps the language honest.

## Repository layout

```
api/index.js    the entire protocol — one zero-dependency serverless function
server.js       local dev server (same handler, same routes, same manifest route)
web/            the site: home, how-it-works, guided demo, agent run, live ledger,
                in-browser verifier (WebCrypto), API docs + playground — seven static
                pages, one shared design system, receipt-evidence drawer
web/fonts/      self-hosted Inter Tight, JetBrains Mono and Instrument Serif (woff2)
smoke.js        end-to-end test suite (20 checks)
scripts/build-check.js  the deploy gate Vercel runs as the build step
vercel.json     pinned deploy config + route table (API + agent discovery manifest)
```

## Deployment

Pinned by config, not by dashboard luck: `vercel.json` sets `framework: null`,
`outputDirectory: web`, `installCommand` and a real build gate
(`node scripts/build-check.js`), so a deployment cannot depend on framework autodetection
or a wrong preset. The `api/` directory is picked up as a serverless function
automatically. Every push to `main` redeploys; pushes to the `journal` and `ledger`
branches never trigger deployments — and if one ever did, it would still build green
because the journal branch carries the full application tree.

## Honest limitations

- **Consistency, not truth.** Matching signatures prove the two sides tell the same story,
  not that the story is true. If agent and merchant collude, receipts reconcile — that is
  why the agent also signs buyer-verifiable outcomes (what arrived, what left the wallet),
  which the merchant cannot forge.
- **Ephemeral until activated.** Without `GITHUB_TOKEN` each serverless instance holds its
  own in-memory copy of the ledger (the snapshot and the site footer say so honestly). With
  it, state is shared and permanent — see *Durable ledger* above.
- **The two merchants are hosted demo sites on this deployment.** The protocol layer —
  signatures, verification, real HTTP conversations, bank settlement, the durable journal —
  is fully real; Cobalt Digital misbehaves on an explicit operator switch so the demo can
  catch a live lie on demand.

## Roadmap

- An agent SDK (sign / verify / submit) so third-party agents can publish their own receipts
- Receipt chains that outlive single sites, so an agent's history travels with it
- Dispute arbitration hooks for third-party attesters

## License

MIT.

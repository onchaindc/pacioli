# Pacioli

**Double-entry receipts for software agents.**

When an AI agent transacts with a website, both sides independently sign a receipt
describing what happened — what was requested, what was delivered, what left the wallet.
Matching signatures reconcile the transaction. Mismatched ones become a public,
cryptographically verifiable dispute, and the merchant's trust score falls.

**Live demo:** <https://pacioli-rosy.vercel.app> · **API:** `GET /api/state` (CORS: `*`)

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
3. **Reconciliation.** The server compares the outcome fields both sides assert. Agreement
   marks the receipt `reconciled`; disagreement marks it `disputed` and attaches the exact
   field-level differences to the receipt, permanently.
4. **Public keys.** Every signing identity publishes its ECDSA public key on the site and
   via `GET /api/state`. Any receipt can be re-verified offline, forever.
5. **Reversibility classes.** Every order is either `compensable` (a 10-minute undo window;
   rollback is recorded as a second double-signed compensation receipt bound to the original)
   or `irreversible` (settles instantly; the agent refuses to sign until a human explicitly
   confirms, via `confirm: true`).

## Try the live demo

1. **Place order** against Meridian Supply — the receipt reconciles, both signatures valid.
2. **Simulate dishonest merchant**, then order from Cobalt Digital — it ships short. The
   receipt turns up `disputed`, a public banner appears, and Cobalt's trust score falls.
   Request a refund: Cobalt signs "refund issued" while the wallet never moves — another
   public dispute.
3. **Place instant order** — the agent pauses and asks for explicit confirmation, because
   the resulting receipt can never be undone.
4. **Roll back** any reversible order inside the undo window — the compensation receipt is
   itself double-signed.

## API

| Method & path | Body | Returns |
| --- | --- | --- |
| `GET /api/state` | — | Full snapshot: wallet, published keys, trust scores, every receipt |
| `POST /api/buy` | `{ site, item, qty, irreversible?, confirm? }` | A receipt — or a refusal awaiting explicit confirmation |
| `POST /api/refund` | `{ action_id }` | A refund receipt, signed by both parties |
| `POST /api/cancel` | `{ action_id }` | Rollback within the undo window, as a double-signed compensation receipt |
| `POST /api/flip` | — | Toggles the simulated dishonest merchant |
| `POST /api/reset` | — | Fresh ledger and new key pairs |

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

console.log(r.action_id, r.status, {
  agentOk: verify(s.keys.agent.public_key, r.agent_claim, r.agent_sig),
  siteOk: verify(s.keys[r.site].public_key, r.site_claim, r.site_sig),
});
```

A dispute is not a failed signature: `agentOk` and `siteOk` are both `true` even when the
receipt is disputed. The two signatures are valid — they simply describe different worlds.

## End-to-end tests

```bash
node smoke.js                        # against localhost:3000
node smoke.js https://pacioli-rosy.vercel.app   # against the live deployment
```

13 checks cover the full protocol lifecycle: reconciliation, refusal of unconfirmed
irreversible orders, the disputed order, the lying refund, rollback and the
no-double-compensation rule, wallet arithmetic, trust scores, public flags, and offline
re-verification of every receipt.

## Repository layout

```
api/index.js    the entire protocol — one zero-dependency serverless function
server.js       local dev server (same handler, same routes)
web/            the site: home, how-it-works, guided demo, live ledger, in-browser
                verifier (WebCrypto), API docs — six static pages, shared design system
smoke.js        end-to-end test suite
vercel.json     route table
```

## Deployment

Zero-config on Vercel: framework preset *Other*, build command empty, output directory
`web`. The `api/` directory is picked up as a serverless function automatically. Every
push to `main` redeploys.

## Honest limitations

- **Consistency, not truth.** Matching signatures prove the two sides tell the same story,
  not that the story is true. If agent and merchant collude, receipts reconcile — that is
  why the agent also signs buyer-verifiable outcomes (what arrived, what left the wallet),
  which the merchant cannot forge.
- **In-memory state.** The demo ledger lives in the serverless function's memory. A cold
  start produces a fresh ledger and new keys; very light traffic usually stays on one warm
  instance, but the demo makes no durability promises.
- **The dishonest merchant is a simulation**, triggered by an explicit toggle — the point
  is to show that the protocol catches the lie, not to model real attackers.

## Roadmap

- Durable ledger (SQLite / KV) so state survives cold starts and instances
- An agent SDK (sign / verify / submit) so third-party agents can publish their own receipts
- Receipt chains that outlive single sites, so an agent's history travels with it
- Dispute arbitration hooks for third-party attesters

## License

MIT.

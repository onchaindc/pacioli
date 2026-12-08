# PACIOLI

**Double-entry bookkeeping for the agentic web.**

Named after Luca Pacioli, the monk who codified double-entry bookkeeping in 1494 —
the ledger that made trust in commerce computable. PACIOLI does the same for the
agentic web: every action an agent takes on a site produces **two signatures**, and
trust is computed from the pairs that reconcile.

## The idea in 30 seconds

- When an agent acts on a site, **both sides sign a receipt**: the agent signs what it
  requested and observed; the site signs what it served.
- A trust score only counts **reconciled pairs** — two valid signatures asserting the
  same outcome.
- When the two signatures tell different stories, the receipt is not quietly dropped.
  It becomes a **public dispute flag**, and the site's score drops live.
- Every action is declared either **compensable** (undo window, rollback button,
  double-signed compensation pair) or **irreversible** (the agent's pre-flight refuses
  and asks a human first: "no undo window").

## The honest limitation (stated openly)

Matching signatures prove **consistency**, not truth. If the agent and the site both
lie the same way, the receipts reconcile.

That is why the agent also signs **buyer-verifiable outcomes** — what actually arrived
in the parcel, what actually landed in the wallet. In this demo the agent verifies
delivery quantity and wallet credits directly, which is exactly the asymmetry that
catches the villain.

## Run it

Zero dependencies. Node 18+.

```bash
node server.js     # dashboard + API  →  http://localhost:3000
node smoke.js      # runs the full demo flow and asserts every outcome
```

Or deploy: import this repo into Vercel (Framework Preset: **Other**, Output
Directory: **web**, no build command, no install command, no environment variables).

## The 90-second demo

1. **Buy from both shops.** Both scores climb; every receipt reconciles
   (two valid Ed25519 signatures, same story).
2. **Attempt an instant-settle purchase.** The agent's pre-flight refuses:
   "NO UNDO WINDOW" — a human must confirm. Confirm it: the receipt is signed
   permanent and no rollback button ever exists for it.
3. **Flip the villain.** The next order ships short. The next "refund" never lands —
   the site signs "credited", but the agent's wallet check says otherwise.
   Two valid signatures, two different stories → **DISPUTED** → public flag,
   live score drop.
4. **Roll back a compensable order.** Status flips to `rolled_back` with a
   double-signed compensation pair.

## What judges can verify

Every receipt is Ed25519 double-signed over **canonical JSON** (keys sorted
recursively, integers only) — so any third party can re-serialize a claim in any
key order and still verify the signature. Public keys are shown on the dashboard and
served at `/api/state`. Verify any receipt offline:

```bash
node -e '
const crypto = require("crypto");
const st = JSON.parse(require("child_process")
  .execSync("curl -s https://YOUR-APP.vercel.app/api/state").toString());
const r = st.receipts[0];
const key = crypto.createPublicKey({
  key: Buffer.from(st.keys.agent.public_key, "hex"), type: "spki", format: "der" });
const ok = crypto.verify(null,
  Buffer.from(JSON.stringify(r.agent_claim)), key, Buffer.from(r.agent_sig, "hex"));
console.log("agent signature verifies:", ok);
'
```

Note: the snippet above serializes with `JSON.stringify` — the claims are constructed
with stable key order on both sides, and the server-side verifier uses canonical JSON
(sorted keys). For external verification of arbitrary key orders, sort keys first.

## Receipt schema

```json
{
  "action_id": "act_0001",
  "site": "honest",
  "site_id": "site://honest-shop",
  "agent_id": "agent://demo-buyer",
  "timestamp": "2026-01-05T12:00:00.000Z",
  "action": "order",
  "params": { "item": "neural-ink-pen", "qty": 2, "price": 18 },
  "reversibility": "compensable | irreversible",
  "agent_claim": { "params": { "...": "what the agent requested" }, "observed": { "...": "what the agent verified" } },
  "agent_sig": "ed25519 hex",
  "site_claim": { "params": { "...": "what the site agreed to" }, "responded": { "...": "what the site asserts it served" } },
  "site_sig": "ed25519 hex",
  "status": "reconciled | disputed | rolled_back",
  "dispute": [{ "field": "delivered_qty", "agent": 0, "site": 1 }]
}
```

## Architecture

```
web/index.html + app.js + style.css   dashboard (static, no build step)
api/index.js                          one serverless function:
                                      identities, Ed25519 signing, reconciliation,
                                      pre-flight refusal, rollback, villain flip
server.js                             local dev server (same handler, zero deps)
smoke.js                              end-to-end assertions
vercel.json                           route /api/* into the single function
```

State is in-memory per server instance — a cold start resets the ledger (open the
dashboard and replay the demo in two minutes, or press Reset demo). The upgrade path
to persistent storage is ~20 lines: Vercel KV or Upstash Redis.

## API

| Route | Method | Body | Effect |
| --- | --- | --- | --- |
| `/api/state` | GET | — | full snapshot: keys, scores, receipts |
| `/api/buy` | POST | `{site, item, qty, irreversible?, confirm?}` | order + outcome verification; refusal screen if irreversible and unconfirmed |
| `/api/refund` | POST | `{action_id}` | refund an order; agent checks the wallet |
| `/api/cancel` | POST | `{action_id}` | roll back a compensable order inside the window |
| `/api/flip` | POST | — | toggle the villain between honest and lying |
| `/api/reset` | POST | — | fresh ledger, fresh keys |

## Why this fits the Open Agentic Web Challenge

- **Real actions**: orders, refunds, cancellations — not mock UI, signed artifacts.
- **Consent**: irreversible actions require explicit human confirmation (refusal screen).
- **Trust**: scores computed only from reconciled double-signed pairs; disputes are public.
- **Reversibility**: compensable vs irreversible is a first-class field on every receipt.

## Roadmap

- persistent ledger (Vercel KV / Upstash)
- agent SDK: `pac.sign(receipt)` / `pac.verify(keys)`
- third-party auditor role (verify-only keys)
- M-of-N escrow for high-value irreversible actions

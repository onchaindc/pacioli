// Pacioli protocol page — interactive anatomy of a receipt.
// A sample receipt (exactly the shape the API returns), one row per field.

const SAMPLE = [
  {
    f: 'action_id', v: '"act_0004"',
    title: 'action_id — the shared anchor',
    text: 'A unique id for this transaction. Both claims and the receipt reference the same id, which is what makes them assertions about one event rather than two unrelated stories.',
  },
  {
    f: 'action', v: '"order"',
    title: 'action — order, refund or cancel',
    text: 'The kind of transaction. Orders create the obligation; refunds compensate a failed one; cancels roll a reversible order back inside its undo window. Every kind produces the same double-signed receipt shape.',
  },
  {
    f: 'params', v: '{ item, qty, price }',
    title: 'params — the agreed terms',
    text: 'What was ordered: item, quantity, integer price. Both sides sign identical params, so a merchant cannot later claim you ordered something else. Reversibility is signed here too — it cannot be quietly changed after the fact.',
  },
  {
    f: 'agent_claim.observed', v: '{ delivered_qty: 0, wallet_debited: 24 }',
    title: 'agent_claim.observed — what really happened to YOU',
    text: 'The buyer-verifiable outcome: how many items physically arrived, and what the wallet actually did. Only the agent can assert this truthfully — the merchant would need the agent\'s private key to forge it. When a merchant ships short, this field is where the lie gets caught.',
  },
  {
    f: 'site_claim.responded', v: '{ delivered_qty: 1, settled: true }',
    title: 'site_claim.responded — what the merchant says it did',
    text: 'The merchant\'s own account of the transaction: what it served and whether it instructed the bank to settle. Signed with the merchant\'s key, so the merchant is locked into its claim — it cannot rewrite history after a dispute.',
  },
  {
    f: 'status', v: '"disputed"',
    title: 'status — reconciled, disputed, rolled_back',
    text: 'reconciled: both signatures describe the same outcome (the only state trust scores reward). disputed: the two stories differ — the exact fields are attached below. rolled_back: a compensable order was undone by a double-signed compensation receipt. Nothing is ever deleted.',
  },
  {
    f: 'dispute', v: '[{ field: "delivered_qty", agent: 0, site: 1 }]',
    title: 'dispute — the exact disagreement, on the record',
    text: 'Field-level differences between the two claims. A dispute is not an error to hide: it is attached to the receipt permanently, in public, so any future agent can weigh the evidence before trusting this merchant.',
  },
  {
    f: 'agent_sig · site_sig', v: '64-byte ECDSA signatures (hex)',
    title: 'agent_sig / site_sig — the two signatures',
    text: 'ECDSA P-256 signatures over the canonical JSON of each claim. Stored raw (r||s, 64 bytes) so a browser can verify them directly with WebCrypto. Both signatures on a disputed receipt remain perfectly valid — that is exactly why the disagreement is meaningful evidence.',
  },
  {
    f: 'settlement', v: '{ instruction, wallet, credited, bank_sig }',
    title: 'settlement — proof the money actually moved',
    text: 'A refund is not real because a merchant says so. The bank moves credits only on a merchant-signed instruction, then signs the instruction, the resulting wallet balance and the credited amount. The agent signs the balance it observed; if those two stories disagree, the refund is disputed. No bank signature, no credit.',
  },
  {
    f: 'compensation', v: '{ agent_claim, agent_sig, site_claim, site_sig, settlement }',
    title: 'compensation — undo, done properly',
    text: 'When a reversible order is rolled back, a second double-signed pair is attached to the original, bound to it by action_id. A real rollback also carries a bank settlement; a failed one has none and is exposed as a dispute. The ledger only grows: the original order stays visible, marked rolled_back or disputed.',
  },
  {
    f: 'agent_sig_ok · site_sig_ok · settlement_ok', v: 'true · true · true',
    title: 'signature checks — recomputed on every read',
    text: 'The server re-verifies the claim signatures, any compensation pair and any bank settlement against the published public keys every time the ledger is read — and you can do the same yourself in the verify page, in your own browser, without trusting this server at all.',
  },
];

const tb = $('#anat-table');
SAMPLE.forEach((row, i) => {
  const tr = document.createElement('tr');
  tr.className = 'anat-row';
  tr.tabIndex = 0;
  tr.setAttribute('role', 'button');
  tr.innerHTML = '<td class="anat-f">' + esc(row.f) + '</td><td class="anat-v">' + esc(row.v) + '</td>';
  const pick = () => select(i);
  tr.onclick = pick;
  tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  tb.appendChild(tr);
});

function select(i) {
  document.querySelectorAll('.anat-row').forEach((r, j) => r.classList.toggle('active', j === i));
  $('#anat-title').textContent = SAMPLE[i].title;
  $('#anat-text').textContent = SAMPLE[i].text;
}
select(0);

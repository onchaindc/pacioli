// Pacioli agent run — an autonomous buyer workflow, in the open.
// The agent uses the same public API and verifies every signature locally with
// WebCrypto. It reasons in trace lines so a human can audit every decision.

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let running = false;
let abortRun = false;

const trace = $('#trace');
function line(kind, text) {
  const div = document.createElement('div');
  div.className = 'tline t-' + kind;
  div.textContent = text;
  trace.appendChild(div);
  trace.scrollTop = trace.scrollHeight;
}

function setBusy(busy) {
  // both the panel buttons and the mobile dock stay in sync
  for (const id of ['#run', '#m-run']) { const el = $(id); if (el) el.disabled = busy; }
  for (const id of ['#stop', '#m-stop']) { const el = $(id); if (el) el.disabled = !busy; }
}

// ---------- the mission ----------
async function runAgent() {
  if (running) return;
  running = true;
  abortRun = false;
  setBusy(true);
  trace.innerHTML = '';
  $('#report').hidden = true;

  const budget = +$('#budget').value;
  const threshold = +$('#policy').value;

  try {
    line('sys', 'booting buyer agent · pacioli protocol v0.2 · mission budget $' + budget);

    // 1 — discover the protocol the way a stranger would
    line('step', 'GET /.well-known/pacioli.json — discovering the protocol');
    let man = null;
    try { man = await fetch('/.well-known/pacioli.json').then(r => r.json()); } catch (e) { /* manifest optional */ }
    if (man) {
      line('think', 'protocol: ' + man.signature.algorithm + ' signatures over canonical JSON — I can verify everything myself, no trust in the merchant or the server needed');
    } else {
      line('warn', 'no discovery manifest found — proceeding with /api/state only');
    }

    // 2 — read public trust evidence BEFORE spending anything
    line('step', 'GET /api/state — reading the public trust evidence');
    let st = await api('state');
    if (st.error) throw new Error(st.error);
    line('think', 'wallet holds $' + st.wallet + ' — policy: merchants below score ' + threshold + ' or with any public dispute are out');
    const eligible = [];
    for (const k of ['honest', 'villain']) {
      const sc = st.scores[k];
      if (sc.score >= threshold && !sc.flagged) {
        eligible.push(k);
        line('ok', merchantName(k) + ' — score ' + sc.score + '/100 · ' + sc.disputed + ' disputes → eligible');
      } else {
        line('err', merchantName(k) + ' — score ' + sc.score + '/100 · ' + sc.disputed + ' disputes → BLACKLISTED before spending a cent');
      }
    }
    if (!eligible.length) {
      line('err', 'no merchant meets the trust policy — mission ends without spending. The evidence did its job before money moved.');
      return;
    }

    // 3 — plan within budget
    const wanted = [
      { m: 'honest',  item: 'monitor-stand', qty: 1 },
      { m: 'villain', item: 'usb-c-cable',   qty: 1 },
      { m: 'honest',  item: 'webcam',        qty: 1 },
    ];
    const plan = [];
    let planned = 0;
    for (const w of wanted) {
      if (!eligible.includes(w.m)) { line('think', 'plan skips ' + merchantName(w.m) + ' — blacklisted by policy'); continue; }
      const price = st.catalog[w.item] * w.qty;
      if (planned + price <= budget) { plan.push({ ...w, price }); planned += price; }
    }
    if (!plan.length) { line('warn', 'nothing affordable inside the budget — mission ends'); return; }
    line('step', 'plan: ' + plan.map(p => ITEMS[p.item] + ' ×' + p.qty + ' from ' + merchantName(p.m)).join(' · ') + ' — $' + planned + ' of $' + budget);

    // 4 — execute, verifying every signature locally as receipts arrive
    const myReceipts = [];
    let verified = 0;
    let spent = 0;
    let received = 0;
    const blacklist = new Set();
    for (const p of plan) {
      if (abortRun) { line('warn', 'mission aborted by operator — receipts so far remain on the ledger'); break; }
      if (blacklist.has(p.m)) { line('think', 'skipping remaining ' + merchantName(p.m) + ' order — blacklisted mid-run on evidence'); continue; }
      line('act', 'POST /api/buy — ' + ITEMS[p.item] + ' ×' + p.qty + ' from ' + merchantName(p.m) + ' ($' + p.price + ')');
      const out = await api('buy', { site: p.m, item: p.item, qty: p.qty });
      await sleep(450);
      if (out.error) { line('err', 'refused: ' + out.error); continue; }
      if (out.refusal) { line('warn', 'instant order requires human sign-off — not granted in this run; the refusal gate held'); continue; }
      const r = out.receipt;
      myReceipts.push(r);
      const [aOk, sOk] = await Promise.all([
        verifySig(st.keys.agent.public_key, r.agent_claim, r.agent_sig),
        verifySig(st.keys[p.m].public_key, r.site_claim, r.site_sig),
      ]);
      if (aOk && sOk) verified++;
      if (r.status === 'reconciled') {
        spent += r.params.price;
        received += r.params.qty;
        line('ok', r.action_id + ' reconciled — both signatures verified locally (' + verified + '/' + myReceipts.length + ' receipts re-checked in this tab)');
      } else {
        const d = (r.dispute && r.dispute[0]) || {};
        line('err', r.action_id + ' DISPUTED — merchant signed ' + fieldLabel(d.field) + ' ' + JSON.stringify(d.site) + ', I observed ' + JSON.stringify(d.agent));
        line('warn', 'policy: blacklisting ' + merchantName(p.m) + ' for the rest of this run — the receipt stays public as evidence');
        blacklist.add(p.m);
      }
      await sleep(550);
    }

    // 5 — try to recover money from a merchant that turned dishonest mid-run
    const victim = myReceipts.find(r => r.action === 'order' && r.status === 'reconciled' && blacklist.has(r.site));
    if (victim && !abortRun) {
      line('act', 'recovery: POST /api/refund on ' + victim.action_id + ' ($' + victim.params.price + ')');
      const out = await api('refund', { action_id: victim.action_id });
      await sleep(450);
      if (out.error) {
        line('warn', 'refund refused: ' + out.error);
      } else {
        const rr = out.receipt;
        myReceipts.push(rr);
        const aOk = await verifySig(st.keys.agent.public_key, rr.agent_claim, rr.agent_sig);
        if (aOk) verified++;
        if (rr.status === 'disputed') {
          line('err', rr.action_id + ' DISPUTED — merchant signed "refund issued", my wallet never moved. Second lie, now public evidence.');
        } else {
          line('ok', rr.action_id + ' reconciled — wallet credited $' + rr.params.amount + ', refund receipt verified locally');
          spent -= rr.params.amount;
        }
      }
      await sleep(500);
    }

    // 6 — final read + report
    if (abortRun) return;
    line('step', 'GET /api/state — final read; trust scores recomputed from signed evidence');
    st = await api('state');
    if (st.error) throw new Error(st.error);
    window.__pstate = st;
    renderBanner(st);
    renderLedgerMeta(st);
    line('ok', 'meridian-supply score ' + st.scores.honest.score + '/100 · cobalt-digital score ' + st.scores.villain.score + '/100 · wallet $' + st.wallet);
    line('sys', 'mission complete — ' + myReceipts.length + ' receipts signed, every one independently verifiable forever');

    // report card
    $('#rep-spent').textContent = '$' + spent;
    $('#rep-received').textContent = received + '/' + myReceipts.filter(r => r.action === 'order').length;
    $('#rep-verified').textContent = verified + '/' + myReceipts.length;
    countUp($('#rep-disputes'), blacklist.size);
    $('#rep-blacklist').textContent = blacklist.size
      ? 'Blacklisted on evidence: ' + [...blacklist].map(merchantName).join(', ') + '. Future runs (and any other agent reading this ledger) can weigh that before paying.'
      : 'No merchant broke its story this run — every receipt reconciled. Flip the dishonest-merchant simulation on the demo page, run me again, and watch the difference.';
    $('#rep-scores').textContent = 'Trust after the run — Meridian Supply ' + st.scores.honest.score + '/100 · Cobalt Digital ' + st.scores.villain.score + '/100 · ledger rev ' + (st.rev || 'in-memory') + '.';
    $('#report').hidden = false;
    $('#report').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    line('err', 'agent error: ' + (e && e.message || e));
  } finally {
    running = false;
    setBusy(false);
  }
}

$('#run').onclick = runAgent;
const stopAgent = () => { abortRun = true; toast('Stop requested — the agent finishes the current step, then halts', 'err'); };
$('#stop').onclick = stopAgent;

// mobile: mission control docked above the tab bar — Run/Stop never scroll away
(function dockControls() {
  const dock = document.createElement('div');
  dock.id = 'm-run-dock';
  dock.innerHTML = '<button class="btn btn-primary" id="m-run">Run the agent</button>' +
    '<button class="btn btn-outline-danger" id="m-stop" disabled>Stop</button>';
  document.body.appendChild(dock);
  document.body.classList.add('has-dock');
  $('#m-run').onclick = runAgent;
  $('#m-stop').onclick = stopAgent;
})();

loadState();
window.PacioliMobile && PacioliMobile.onSync(loadState);

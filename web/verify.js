// Pacioli verify — re-verify receipts IN THE BROWSER with WebCrypto, then break one
// on purpose. The canonical JSON + WebCrypto helpers live in site.js.

let state = null;
let current = null;
let currentSel = null;
let lastResult = null;
let verifySeq = 0;

const urlReceipt = new URLSearchParams(location.search).get('receipt');

const setBadge = (id, ok) => {
  const b = $(id);
  if (!b) return;
  b.textContent = ok ? 'PASS' : 'FAIL';
  b.className = 'badge ' + (ok ? 'badge-pass' : 'badge-fail');
};
const resetBadges = () => {
  for (const [b, li] of [['#badge-agent', '#res-agent'], ['#badge-site', '#res-site'], ['#badge-settlement', '#res-settlement'], ['#badge-tamper', '#res-tamper']]) {
    $(b).textContent = 'idle';
    $(b).className = 'badge badge-idle';
    if (li === '#res-tamper' || li === '#res-settlement') $(li).hidden = true;
    if (li === '#res-site') $(li).hidden = false;
  }
  $('#settlement-box').hidden = true;
  $('#tamper-explain').hidden = true;
};

function settlementOf(r) {
  return (r && (r.settlement || (r.compensation && r.compensation.settlement))) || null;
}

function renderSettlement() {
  const s = settlementOf(current);
  const box = $('#settlement-box'), li = $('#res-settlement');
  box.hidden = !s;
  li.hidden = !s;
  if (s) $('#settlement-json').innerHTML = jsonHtml(s);
}

function renderClaims() {
  const topup = current.action === 'topup';
  $('#agent-claim').innerHTML = jsonHtml(current.agent_claim);
  $('#site-claim').innerHTML = jsonHtml(topup ? current.topup : current.site_claim);
  const title = $('#site-claim-title');
  if (title) {
    title.innerHTML = topup
      ? '<span class="dot" style="background:var(--blue)"></span>on-chain evidence — what the chain proves'
      : '<span class="dot" style="background:var(--blue)"></span>site_claim — what the merchant signed';
  }
}

async function verifyCurrent(showToast) {
  if (!current) return false;
  const target = current;
  const seq = ++verifySeq;
  const topup = target.action === 'topup';
  const settle = settlementOf(target);
  const siteKey = state.keys[target.site] && state.keys[target.site].public_key;
  const bankKey = state.keys.bank && state.keys.bank.public_key;
  const [agentOk, siteOk, bankOk] = await Promise.all([
    verifySig(state.keys.agent.public_key, target.agent_claim, target.agent_sig),
    topup || !siteKey ? Promise.resolve(null) : verifySig(siteKey, target.site_claim, target.site_sig),
    settle && bankKey
      ? verifySig(bankKey, { instruction: settle.instruction, wallet: settle.wallet, credited: settle.credited }, settle.bank_sig)
      : Promise.resolve(!settle),
  ]);
  const ok = agentOk && (topup || siteOk) && bankOk;
  // a slower verification must not paint over a newer selection
  if (seq !== verifySeq || current !== target) return ok;
  setBadge('#badge-agent', agentOk);
  $('#res-site').hidden = topup;
  if (!topup) setBadge('#badge-site', siteOk);
  if (settle) setBadge('#badge-settlement', bankOk);
  lastResult = {
    id: target.action_id, at: new Date().toISOString(),
    agentOk, siteOk: topup ? null : siteOk, bankOk: settle ? bankOk : null,
    hasSettlement: !!settle, topup,
  };
  if (showToast) toast(ok
    ? (topup
      ? 'Ledger signature and on-chain USDC transfer verified — no merchant signature is required'
      : 'Signatures rebuilt from canonical JSON and checked with WebCrypto' + (settle ? ' — including the bank settlement' : ''))
    : 'A signature failed — the claim or the key does not match', ok ? 'ok' : 'err');
  return ok;
}

function renderPicker() {
  const sel = $('#receipt-select');
  const previous = sel.value || currentSel;
  sel.innerHTML = '';
  const list = [...state.receipts].reverse();
  $('#empty-note').hidden = list.length > 0;
  if (!list.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No receipts on the ledger yet';
    sel.appendChild(opt);
  }
  for (const r of list) {
    const opt = document.createElement('option');
    opt.value = r.action_id;
    opt.textContent = r.action_id + ' · ' + r.action + ' · ' + r.status + ' · ' + merchantName(r.site);
    sel.appendChild(opt);
  }
  if (previous && list.some(r => r.action_id === previous)) sel.value = previous;
  else if (urlReceipt && list.some(r => r.action_id === urlReceipt)) sel.value = urlReceipt;
  pickAuto();
}

function pickAuto() {
  currentSel = $('#receipt-select').value || null;
  const next = state.receipts.find(r => r.action_id === currentSel) || null;
  const changed = !next || !current || current.action_id !== next.action_id || JSON.stringify(current) !== JSON.stringify(next);
  current = next;
  if (!current) {
    $('#agent-claim').textContent = '// no receipt selected';
    $('#site-claim').textContent = '// no receipt selected';
    if (changed) resetBadges();
    return;
  }
  if (changed) {
    resetBadges();
    renderClaims();
    renderSettlement();
    verifyCurrent(false);
  }
}

$('#receipt-select').onchange = () => {
  pickAuto();
  document.querySelector('.verify-grid').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};

$('#verify-btn').onclick = () => verifyCurrent(true);

$('#copy-report').onclick = async () => {
  if (!current) { toast('Select a receipt first', 'err'); return; }
  if (!lastResult || lastResult.id !== current.action_id) await verifyCurrent(false);
  const res = lastResult || {};
  const verdict = (ok) => ok === null || ok === undefined ? 'not checked' : (ok ? 'PASS' : 'FAIL');
  let report;
  try {
    report = [
      'Pacioli receipt verification',
      'receipt    : ' + current.action_id,
      'action     : ' + current.action + ' · ' + current.status + ' · ' + merchantName(current.site),
      'checked at : ' + (res.at || new Date().toISOString()),
      'method     : canonical JSON + ECDSA P-256, WebCrypto, in this browser',
      'origin     : ' + location.origin,
      '',
      'agent_sig  : ' + verdict(res.agentOk),
      'site_sig   : ' + (current.action === 'topup' ? 'not required (on-chain top-up)' : verdict(res.siteOk)),
      'bank_sig   : ' + (res.hasSettlement ? verdict(res.bankOk) : 'no settlement on this receipt'),
      '',
      'agent_claim (canonical): ' + canon(current.agent_claim),
      current.action === 'topup'
        ? 'on-chain evidence: ' + canon(current.topup)
        : 'site_claim  (canonical): ' + canon(current.site_claim),
    ].join('\n');
  } catch (e) {
    report = 'Pacioli verification report\nreceipt: ' + current.action_id + '\nclaim could not be re-serialized';
  }
  const ok = await copyText(report);
  toast(ok ? 'Verification report copied — plain text, no server needed' : 'Copy failed', ok ? 'ok' : 'err');
};

$('#verify-all-btn').onclick = async () => {
  const note = $('#verify-all-note');
  if (!state.receipts.length) { note.textContent = 'Nothing to verify yet — run the demo first.'; return; }
  note.textContent = 'Verifying ' + state.receipts.length + ' receipts in this tab…';
  let ok = 0, settlements = 0, compensations = 0, topups = 0;
  try {
    for (const r of state.receipts) {
      const topup = r.action === 'topup';
      const settle = settlementOf(r);
      const siteKey = state.keys[r.site] && state.keys[r.site].public_key;
      const bankKey = state.keys.bank && state.keys.bank.public_key;
      const [a, s, bank] = await Promise.all([
        verifySig(state.keys.agent.public_key, r.agent_claim, r.agent_sig),
        topup || !siteKey ? Promise.resolve(true) : verifySig(siteKey, r.site_claim, r.site_sig),
        settle && bankKey
          ? verifySig(bankKey, { instruction: settle.instruction, wallet: settle.wallet, credited: settle.credited }, settle.bank_sig)
          : Promise.resolve(!settle),
      ]);
      const compOk = topup || !r.compensation || await Promise.all([
        verifySig(state.keys.agent.public_key, r.compensation.agent_claim, r.compensation.agent_sig),
        verifySig(siteKey, r.compensation.site_claim, r.compensation.site_sig),
      ]).then(([ca, cs]) => ca && cs);
      if (settle) settlements++;
      if (r.compensation) compensations++;
      if (topup) topups++;
      if (a && s && bank && compOk) ok++;
    }
    const extras = [];
    if (settlements) extras.push(settlements + ' bank settlement' + (settlements === 1 ? '' : 's'));
    if (compensations) extras.push(compensations + ' compensation pair' + (compensations === 1 ? '' : 's'));
    if (topups) extras.push(topups + ' on-chain top-up' + (topups === 1 ? '' : 's'));
    note.textContent = '✓ ' + ok + ' of ' + state.receipts.length + ' receipts carry valid signatures, re-checked with WebCrypto against the published keys' +
      (extras.length ? ' — including ' + extras.join(' and ') : '') + '.';
    toast(ok === state.receipts.length ? 'All ' + ok + ' receipts verified locally' : (state.receipts.length - ok) + ' receipt(s) failed verification', ok === state.receipts.length ? 'ok' : 'err');
  } catch (e) {
    note.textContent = 'Verification stopped: ' + ((e && e.message) || e);
    toast('Could not verify every receipt', 'err');
  }
};

$('#tamper-btn').onclick = async () => {
  if (!current) { toast('Select a receipt first', 'err'); return; }
  const obs = (current.agent_claim.observed || {});
  let field, before, after;
  const forged = JSON.parse(JSON.stringify(current.agent_claim));
  if ('delivered_qty' in obs) {
    field = 'delivered_qty'; before = obs.delivered_qty; after = obs.delivered_qty + 1;
    forged.observed.delivered_qty = after;
  } else if ('wallet_credited' in obs) {
    field = 'wallet_credited'; before = obs.wallet_credited; after = obs.wallet_credited + 1;
    forged.observed.wallet_credited = after;
  } else {
    toast('This receipt has no tamperable outcome field', 'err');
    return;
  }
  // The original claim still verifies; the forged one must not.
  const topup = current.action === 'topup';
  const siteKey = state.keys[current.site] && state.keys[current.site].public_key;
  const [originalOk, forgedOk, siteOk] = await Promise.all([
    verifySig(state.keys.agent.public_key, current.agent_claim, current.agent_sig),
    verifySig(state.keys.agent.public_key, forged, current.agent_sig),
    topup || !siteKey ? Promise.resolve(true) : verifySig(siteKey, current.site_claim, current.site_sig),
  ]);
  const caught = !forgedOk;
  $('#res-tamper').hidden = false;
  const badge = $('#badge-tamper');
  badge.textContent = caught ? 'FORGERY CAUGHT' : 'FORGERY PASSED';
  badge.className = 'badge ' + (caught ? 'badge-pass' : 'badge-fail');
  setBadge('#badge-agent', originalOk);
  $('#res-site').hidden = topup;
  if (!topup) setBadge('#badge-site', siteOk);
  $('#tamper-field').textContent = field + ': ' + before + ' → ' + after;
  $('#tamper-explain').hidden = false;
  $('#tamper-explain').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (caught) toast('One field altered — the agent signature now FAILS. Forgery detected.', 'err');
  else toast('Unexpected: the forged claim verified. Investigate.', 'err');
};

// ---------- init + live sync ----------
async function init() {
  if (!window.crypto || !crypto.subtle) {
    toast('WebCrypto unavailable in this context — open the site over HTTPS', 'err');
    return;
  }
  const s = await loadState();
  if (!s) return;
  state = s;
  renderKeysInto('#keys-body', state);
  renderPicker();
}
init();

async function syncOnce() {
  const prev = state ? state.receipts.map(r => r.action_id + ':' + r.status).join(',') : '';
  const s = await loadState();
  if (!s) return;
  state = s;
  renderKeysInto('#keys-body', state);
  const ids = state.receipts.map(r => r.action_id + ':' + r.status).join(',');
  if (ids !== prev) {
    renderPicker();
  } else if (current) {
    const fresh = state.receipts.find(r => r.action_id === current.action_id);
    if (fresh) { current = fresh; renderClaims(); renderSettlement(); verifyCurrent(false); }
  }
}
startPolling(syncOnce, 3000);
document.addEventListener('pacioli:refresh', syncOnce);
window.PacioliMobile && PacioliMobile.onSync(syncOnce);

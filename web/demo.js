// Pacioli guided demo — five steps that run the real protocol and explain the logic
// as it happens. Progress is derived from the live ledger, so it survives reloads.

let state = null;
let pendingOrder = null;

const STEPS = [
  {
    title: 'Buy from an honest merchant',
    do: 'Press the button — the agent buys a monitor stand from Meridian Supply for $24.',
    watch: [
      'A receipt appears with TWO signatures — one from the agent, one from the merchant.',
      'Status: reconciled. Both signatures tell the same story.',
      'Meridian’s trust score holds at 100 — it only counts reconciled receipts.',
    ],
    run: () => buy({ site: 'honest', item: 'monitor-stand', qty: 1 }),
    done: (s) => s.receipts.some(r => r.action === 'order' && r.site === 'honest' && r.status === 'reconciled'),
  },
  {
    title: 'Order from Cobalt Digital too — honest, for now',
    do: 'Buy a USB-C cable from Cobalt Digital ($9). Keep this receipt — it becomes evidence later.',
    watch: [
      'A second merchant, also honest: the receipt reconciles, Cobalt’s score is 100.',
      'Both orders are reversible — each holds a 10-minute undo window.',
    ],
    run: () => buy({ site: 'villain', item: 'usb-c-cable', qty: 1 }),
    done: (s) => s.receipts.some(r => r.action === 'order' && r.site === 'villain' && r.status === 'reconciled'),
  },
  {
    title: 'The point of no return needs YOU',
    do: 'Press the button to place an instant order. The agent will stop and ask you to confirm.',
    watch: [
      'The agent REFUSES to sign until a human approves — that pause is part of the protocol itself.',
      'After you confirm, the receipt settles instantly. There is no undo for it, ever.',
    ],
    run: () => startInstantFlow(),
    done: (s) => s.receipts.some(r => r.action === 'order' && r.reversibility === 'irreversible' && r.status === 'reconciled'),
  },
  {
    title: 'Turn the merchant dishonest — live',
    do: 'Press the operator switch to turn Cobalt Digital dishonest, then buy another USB-C cable from Cobalt.',
    watch: [
      'Cobalt now ships fewer items than paid for — and signs its own lie.',
      'The receipt turns DISPUTED: two valid signatures with the exact mismatch attached in public.',
      'The red banner appears site-wide and Cobalt’s trust score falls.',
    ],
    run: async () => {
      if (!state.flipped) {
        const out = await api('flip', {});
        if (out.error) { toast(out.error, 'err'); return out; }
        toast(out.message, 'err');
      }
      return buy({ site: 'villain', item: 'usb-c-cable', qty: 1 });
    },
    done: (s) => s.receipts.some(r => r.action === 'order' && r.status === 'disputed'),
  },
  {
    title: 'Catch the lying refund',
    do: 'Request a refund for an un-refunded Cobalt order — if none is left, the tour places one for you.',
    watch: [
      'Cobalt signs “refund issued” — but never instructs the bank, so no settlement receipt exists.',
      'The agent observes $0 arrive. A second public dispute, this time on the wallet credit.',
      'Cobalt’s score collapses and stays publicly flagged. Then prove it yourself on Verify.',
    ],
    run: async () => {
      let target = state.receipts.find(r => r.action === 'order' && r.site === 'villain' && r.status === 'reconciled' && !hasCompensationFor(state, r.action_id));
      if (!target) {
        // self-healing: any visitor can complete this step from any ledger state —
        // settle Cobalt back to honest, place a fresh order, refund that one
        if (state.flipped) {
          const f = await api('flip', {});
          if (f.error) { toast(f.error, 'err'); return; }
          toast('Cobalt is honest again — placing a fresh order to refund', 'ok');
          await refresh();
        }
        const fresh = await buy({ site: 'villain', item: 'usb-c-cable', qty: 1 });
        if (!(fresh && fresh.receipt && fresh.receipt.status === 'reconciled')) {
          toast('Could not place a fresh Cobalt order — ' + ((fresh && fresh.error) || 'try again'), 'err');
          return;
        }
        target = fresh.receipt;
      }
      return receiptAction('refund', target.action_id);
    },
    done: (s) => s.receipts.some(r => r.action === 'refund' && r.status === 'disputed'),
  },
];

let stepsHash = '';
function renderSteps() {
  // rebuild ONLY when progress actually changed — the poll must never re-render
  // under the cursor (that was the "buttons appearing and disappearing" bug)
  const dones = STEPS.map(s => s.done(state));
  const activeIdx = dones.indexOf(false);
  const hash = JSON.stringify([dones, activeIdx]);
  if (hash === stepsHash) return;
  stepsHash = hash;

  const wrap = $('#tour-steps');
  const doneCount = dones.filter(Boolean).length;
  wrap.innerHTML =
    '<div class="tour-progress' + (doneCount === STEPS.length ? ' complete' : '') + '" role="group" aria-label="Tour progress">' +
      '<div class="tp-head"><span>Tour progress</span><b>' + doneCount + ' / ' + STEPS.length + '</b></div>' +
      '<div class="tp-track"><i style="width:' + Math.round(doneCount / STEPS.length * 100) + '%"></i></div>' +
    '</div>';
  STEPS.forEach((st, i) => {
    const isDone = dones[i];
    const isActive = i === activeIdx;
    const card = document.createElement('div');
    card.className = 'step-card' + (isDone ? ' done' : '') + (isActive ? ' active' : '');
    card.innerHTML =
      '<div class="step-head"><span class="step-no">STEP ' + (i + 1) + ' / 5</span><h3>' + esc(st.title) + '</h3>' +
      (isDone ? '<span class="done-pill">done</span>' : '') + '</div>' +
      '<p>' + esc(st.do) + '</p>' +
      '<ul class="watch">' + st.watch.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' +
      (isActive ? '<button class="btn btn-primary btn-sm" data-step="' + i + '">Do this step</button>' : '');
    wrap.appendChild(card);
  });
  wrap.querySelectorAll('button[data-step]').forEach(b => {
    b.onclick = async () => {
      if (b.disabled) return;
      const label = b.textContent;
      b.disabled = true;
      b.textContent = 'Working…';
      try { await STEPS[+b.dataset.step].run(); }
      finally {
        if (b.isConnected) { b.disabled = false; b.textContent = label; }
        // on a phone the feed sits below the rail — bring the new receipt into view
        if (matchMedia('(max-width: 1080px)').matches) {
          const feed = $('#feed-body');
          if (feed) feed.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    };
  });
  if (activeIdx === -1 && !wrap.querySelector('.tour-complete')) {
    const done = document.createElement('div');
    done.className = 'step-card tour-complete';
    done.innerHTML =
      '<div class="step-head"><span class="step-no">COMPLETE</span><h3>Tour complete — now let go</h3></div>' +
      '<p>The ledger now holds every important situation: reconciled orders, a compensation receipt, a human-confirmed instant order, and two public disputes. Finish the story:</p>' +
      '<p style="margin-bottom:0"><a class="btn btn-primary btn-sm" href="agent.html" style="width:auto;margin-bottom:6px">Send the agent on an autonomous run</a> ' +
      '<a class="btn btn-outline btn-sm" href="verify.html" style="width:auto;margin-bottom:6px">Verify the disputed receipts</a> ' +
      '<a class="btn btn-outline btn-sm" href="ledger.html" style="width:auto">Inspect the ledger</a></p>';
    wrap.appendChild(done);
  }
}

// ---------- console actions ----------
async function buy(body) {
  const out = await api('buy', body);
  if (out.error) toast(out.error, 'err');
  else {
    if (out.receipt.status === 'reconciled') toast(out.receipt.action_id + ' reconciled — both signatures agree', 'ok');
    else toast(out.receipt.action_id + ' disputed — the two signatures disagree', 'err');
    window.PacioliMobile && PacioliMobile.stamp(out.receipt);
  }
  await refresh();
  return out;
}

async function guarded(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); }
  finally { btn.disabled = false; }
}

$('#buy').onclick = () => guarded($('#buy'), () => buy({ site: $('#site').value, item: $('#item').value, qty: +$('#qty').value }));

function closeRefusal(restoreFocus) {
  const overlay = $('#refusal-overlay');
  if (!overlay) return;
  overlay.hidden = true;
  pendingOrder = null;
  window.syncScrollLock && syncScrollLock();
  const back = window.__refusalFocus;
  window.__refusalFocus = null;
  if (restoreFocus && back && back.focus && document.contains(back) && back.getClientRects().length) back.focus();
}

$('#irrev').onclick = () => guarded($('#irrev'), async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value, irreversible: true });
  if (out.refusal) {
    pendingOrder = { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value };
    $('#refusal-warning').textContent = out.warning;
    $('#refusal-preview').textContent = JSON.stringify(out.preview, null, 2);
    // a mouse click does not always move focus to the button
    window.__refusalFocus = document.activeElement === document.body ? $('#irrev') : document.activeElement;
    $('#refusal-overlay').hidden = false;
    window.syncScrollLock && syncScrollLock();
    $('#refusal-proceed').focus();
  } else if (out.error) {
    toast(out.error, 'err');
  }
  await refresh();
});

function startInstantFlow() {
  $('#site').value = 'honest';
  $('#item').value = 'webcam';
  $('#qty').value = '1';
  $('#irrev').click();
}

$('#refusal-cancel').onclick = () => {
  closeRefusal(true);
  toast('Cancelled — no order was placed. The human gate held.', 'ok');
};

$('#refusal-proceed').onclick = async () => {
  const btn = $('#refusal-proceed');
  if (btn.disabled || !pendingOrder) return;
  const order = { ...pendingOrder };
  btn.disabled = true;
  closeRefusal(true);
  try {
    const out = await api('buy', { ...order, irreversible: true, confirm: true });
    if (out.receipt) {
      toast(out.receipt.action_id + ' signed — instant orders are permanent', 'ok');
      window.PacioliMobile && PacioliMobile.stamp(out.receipt);
    } else toast(out.error || 'error', 'err');
    await refresh();
  } finally {
    btn.disabled = false;
  }
};

$('#flip').onclick = () => guarded($('#flip'), async () => {
  const out = await api('flip', {});
  if (out.error) { toast(out.error, 'err'); return; }
  toast(out.message || (out.flipped ? 'Cobalt Digital is dishonest now' : 'Cobalt Digital is honest again'), out.flipped ? 'err' : 'ok');
  await refresh();
});

$('#reset').onclick = () => guarded($('#reset'), async () => {
  if (!confirm('Reset the public ledger for everyone? Receipts and the operator switch are cleared; signing keys stay.')) return;
  const out = await api('reset', {});
  if (out && out.ok === false) {
    toast('Reset is operator-only on this deployment — the public ledger belongs to everyone. You don’t need it: every step below adapts to the current ledger state.', '');
    return;
  }
  if (!out || out.error) { toast((out && out.error) || 'Could not reset the ledger', 'err'); return; }
  toast('Ledger reset — the tour starts fresh', 'ok');
  await refresh();
});

// close the confirmation dialog with Escape — the gate still held
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#refusal-overlay').hidden) closeRefusal(true);
});

// ---------- live loop ----------
async function refresh() {
  const s = await loadState();
  if (!s) return;
  state = s;
  renderReceiptsInto('#feed-body', state, false);
  renderSteps();
  setText('#feed-count', state.receipts.length + (state.receipts.length === 1 ? ' receipt' : ' receipts'));
  const flip = $('#flip');
  if (flip) {
    flip.textContent = state.flipped ? 'Turn Cobalt honest' : 'Turn Cobalt dishonest';
    flip.className = 'btn ' + (state.flipped ? 'btn-outline' : 'btn-outline-danger');
    flip.title = state.flipped ? 'Cobalt is acting dishonestly right now' : 'Cobalt is acting honestly right now';
  }
}

startPolling(refresh, 2500);
document.addEventListener('pacioli:refresh', refresh);
window.PacioliMobile && PacioliMobile.onSync(refresh);

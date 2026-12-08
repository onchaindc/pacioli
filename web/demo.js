// Pacioli guided demo — five steps that run the real protocol and explain the logic
// as it happens. Progress is derived from the live ledger, so it survives reloads.

let state = null;
let pendingOrder = null;

// ---------- the tour ----------
const STEPS = [
  {
    title: 'Buy from an honest merchant',
    do: 'Press the button — the agent buys a monitor stand from Meridian Supply for $24.',
    watch: [
      'A receipt appears with TWO signatures — one from the agent, one from the merchant.',
      'Status: reconciled. Both signatures tell the same story, so the transaction checks out.',
      'Meridian\u2019s trust score holds at 100 — it only counts reconciled receipts.',
    ],
    run: () => buy({ site: 'honest', item: 'monitor-stand', qty: 1 }),
    done: (s) => s.receipts.some(r => r.action === 'order' && r.site === 'honest' && r.status === 'reconciled'),
  },
  {
    title: 'Order from Cobalt Digital too — honest, for now',
    do: 'Buy a USB-C cable from Cobalt Digital ($9). Keep this receipt — it becomes evidence later.',
    watch: [
      'A second merchant, also honest: the receipt reconciles, Cobalt\u2019s score is 100.',
      'Both orders are reversible — each holds a 10-minute undo window.',
    ],
    run: () => buy({ site: 'villain', item: 'usb-c-cable', qty: 1 }),
    done: (s) => s.receipts.some(r => r.action === 'order' && r.site === 'villain' && r.status === 'reconciled'),
  },
  {
    title: 'The point of no return needs YOU',
    do: 'Press the button to place an instant order. The agent will stop and ask you to confirm.',
    watch: [
      'The agent REFUSES to sign until a human approves — that pause is the confirmation dialog, part of the protocol itself.',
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
      'The receipt turns DISPUTED: two valid signatures, two different stories. The exact mismatch (delivered quantity) is attached in public.',
      'The red banner appears site-wide and Cobalt\u2019s trust score falls.',
    ],
    run: async () => {
      if (!state.flipped) {
        const out = await api('flip', {});
        toast(out.message, 'err');
      }
      return buy({ site: 'villain', item: 'usb-c-cable', qty: 1 });
    },
    done: (s) => s.receipts.some(r => r.action === 'order' && r.status === 'disputed'),
  },
  {
    title: 'Catch the lying refund',
    do: 'Request a refund for the honest-phase Cobalt order from step 2.',
    watch: [
      'Cobalt signs \u201crefund issued\u201d — but the wallet never receives anything.',
      'A second public dispute, this time on the wallet credit. The lie is on the record.',
      'Cobalt\u2019s score collapses and stays publicly flagged. Then go to Verify and prove both signatures yourself.',
    ],
    run: async () => {
      const target = state.receipts.find(r => r.action === 'order' && r.site === 'villain' && r.status === 'reconciled');
      if (!target) {
        toast('This step needs a reconciled Cobalt order — reset the demo and follow the steps in order.', 'err');
        return;
      }
      const out = await rowAction('refund', target.action_id);
      return out;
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
  wrap.innerHTML = '';
  STEPS.forEach((st, i) => {
    const isDone = st.done(state);
    const isActive = i === activeIdx;
    const card = document.createElement('div');
    card.className = 'step-card' + (isDone ? ' done' : '') + (isActive ? ' active' : '');
    card.innerHTML =
      '<div class="step-head"><span class="step-no">STEP ' + (i + 1) + '/5</span><h3>' + esc(st.title) + '</h3>' +
      (isDone ? '<span class="done-pill">done</span>' : '') + '</div>' +
      '<p>' + esc(st.do) + '</p>' +
      '<ul class="watch">' + st.watch.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' +
      (isActive && !isDone ? '<button class="btn btn-primary btn-sm" data-step="' + i + '">Do this step</button>' : '');
    wrap.appendChild(card);
  });
  const btns = wrap.querySelectorAll('button[data-step]');
  btns.forEach(b => { b.onclick = () => STEPS[+b.dataset.step].run(); });
  if (activeIdx === -1 && !wrap.querySelector('.tour-complete')) {
    const done = document.createElement('div');
    done.className = 'step-card tour-complete';
    done.innerHTML =
      '<div class="step-head"><span class="step-no">COMPLETE</span><h3>Tour complete — now let go</h3></div>' +
      '<p>The ledger now holds every important situation: reconciled orders, a compensation receipt, a human-confirmed instant order, and two public disputes. Finish the story:</p>' +
      '<p style="margin-bottom:0"><a class="btn btn-primary btn-sm" href="agent.html">Send the agent on an autonomous run</a> ' +
      '<a class="btn btn-outline btn-sm" href="verify.html">Verify the disputed receipts</a> ' +
      '<a class="btn btn-outline btn-sm" href="ledger.html">Inspect the ledger</a></p>';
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
    // mobile payoff: the signed receipt slams onto the screen as a stamp
    window.PacioliMobile && PacioliMobile.stamp(out.receipt);
  }
  refresh();
  return out;
}

$('#buy').onclick = () => buy({ site: $('#site').value, item: $('#item').value, qty: +$('#qty').value });

$('#irrev').onclick = async () => {
  const out = await api('buy', { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value, irreversible: true });
  if (out.refusal) {
    // The agent refuses to sign an irreversible order until a human confirms.
    pendingOrder = { site: $('#site').value, item: $('#item').value, qty: +$('#qty').value };
    $('#refusal-warning').textContent = out.warning;
    $('#refusal-preview').textContent = JSON.stringify(out.preview, null, 2);
    $('#refusal-overlay').hidden = false;
  } else if (out.error) {
    toast(out.error, 'err');
  }
  refresh();
};

function startInstantFlow() {
  $('#site').value = 'honest';
  $('#item').value = 'webcam';
  $('#qty').value = '1';
  $('#irrev').click();
}

$('#refusal-cancel').onclick = () => {
  $('#refusal-overlay').hidden = true;
  pendingOrder = null;
  toast('Cancelled — no order was placed. The human gate held.', 'ok');
};

$('#refusal-proceed').onclick = async () => {
  $('#refusal-overlay').hidden = true;
  if (!pendingOrder) return;
  const out = await api('buy', { ...pendingOrder, irreversible: true, confirm: true });
  if (out.receipt) {
    toast(out.receipt.action_id + ' signed — instant orders are permanent', 'ok');
    window.PacioliMobile && PacioliMobile.stamp(out.receipt);
  }
  else toast(out.error || 'error', 'err');
  refresh();
};

$('#flip').onclick = async () => {
  const out = await api('flip', {});
  toast(out.message, out.flipped ? 'err' : 'ok');
  refresh();
};

$('#reset').onclick = async () => {
  await api('reset', {});
  toast('Ledger reset — the tour starts fresh', 'ok');
  refresh();
};

// ---------- live loop ----------
async function refresh() {
  state = await loadState();
  renderReceiptsInto('#feed-body', state, false);
  renderSteps();
}
refresh();
setInterval(refresh, 2500);
window.PacioliMobile && PacioliMobile.onSync(refresh);

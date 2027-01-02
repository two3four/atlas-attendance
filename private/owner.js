'use strict';
/* Owner-only screens (profit, reports, salaries, value board, profit goal, side deals, loans,
   notification log, badge approvals, storage, outside messages, voice relay).
   Served only to the owner's login – admin and staff never download this file. */
const OWNER_SECTIONS = [['money', '💰 Profit'], ['reports', '📈 Reports'], ['expenses', '💸 Expenses'], ['salaries', '💵 Salary payments'], ['income', '🧮 Income & calculator'], ['people', '👥 People & admin'], ['value', '💎 Value board'], ['late', '⏰ Late insights'], ['deals', '🤝 Side deals'], ['loans', '💸 Loans & I owe'], ['notifs', '🔔 Notifications']];
async function ownerView(v) {
  S.ownerSub = S.ownerSub || 'money';
  const chips = `<div class="onav-wrap"><button type="button" class="onav-arrow l" aria-label="Show tabs on the left">‹</button><div class="owner-nav">${OWNER_SECTIONS.map(([k, l]) => `<button type="button" class="chip-btn ${S.ownerSub === k ? 'on' : ''}" data-osec="${k}">${l}</button>`).join('')}</div><button type="button" class="onav-arrow r" aria-label="Show tabs on the right">›</button></div>`;
  const bindChips = () => {
    v.querySelectorAll('[data-osec]').forEach((b) => b.onclick = () => { S.ownerSub = b.dataset.osec; S.onavX = v.querySelector('.owner-nav')?.scrollLeft || 0; renderView(); });
    const nav = v.querySelector('.owner-nav'), wrap = v.querySelector('.onav-wrap'); if (!nav) return;
    // arrows to slide the tab row left / right (shown only when there are more tabs that way)
    const upd = () => { wrap.classList.toggle('can-l', nav.scrollLeft > 4); wrap.classList.toggle('can-r', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4); };
    wrap.querySelector('.onav-arrow.l').onclick = () => nav.scrollBy({ left: -Math.max(200, nav.clientWidth * 0.7), behavior: 'smooth' });
    wrap.querySelector('.onav-arrow.r').onclick = () => nav.scrollBy({ left: Math.max(200, nav.clientWidth * 0.7), behavior: 'smooth' });
    nav.addEventListener('scroll', upd, { passive: true });
    nav.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && nav.scrollWidth > nav.clientWidth) { e.preventDefault(); nav.scrollLeft += e.deltaY; } }, { passive: false });
    window.addEventListener('resize', upd, { passive: true });
    nav.scrollLeft = S.onavX || 0;
    const on = nav.querySelector('.chip-btn.on'); if (on && (on.offsetLeft < nav.scrollLeft || on.offsetLeft + on.offsetWidth > nav.scrollLeft + nav.clientWidth)) nav.scrollLeft = on.offsetLeft - 40;
    upd(); setTimeout(upd, 300);
  };
  if (S.ownerSub === 'loans') { v.innerHTML = chips + '<div id="oiowe"></div><div id="osub"></div>'; bindChips(); iOweView(v.querySelector('#oiowe')); return loansView(v.querySelector('#osub')); }
  if (S.ownerSub === 'deals') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return sideDeals(v.querySelector('#osub')); }
  if (S.ownerSub === 'late') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return lateInsightsView(v.querySelector('#osub')); }
  if (S.ownerSub === 'value') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return valueBoard(v.querySelector('#osub')); }
  if (S.ownerSub === 'notifs') { v.innerHTML = chips + '<div id="oso"></div><div id="osub"></div>'; bindChips(); shoutoutsCard(v.querySelector('#oso')); return notifLogCard(v.querySelector('#osub'), null, null); }
  if (S.ownerSub === 'reports' || S.ownerSub === 'expenses') {
    v.innerHTML = chips + '<div id="osub"></div>'; bindChips();
    return (S.ownerSub === 'reports' ? ownerReports : expensesView)(v.querySelector('#osub'));
  }
  await ownerMain(v);
  v.insertAdjacentHTML('afterbegin', chips); bindChips();
  // show only the chosen section
  v.querySelectorAll('[data-sec]').forEach((el) => el.classList.toggle('hidden', el.dataset.sec !== S.ownerSub));
}
async function ownerMain(v) {
  const [pm, c, people, sp] = await Promise.all([api('/api/owner/perms'), api('/api/owner/costs?month=' + S.month), api('/api/owner/people'), api('/api/owner/salary-pays?month=' + S.month)]);
  let f0 = { salEntered: true, partsPaid: true, partsDue: false, expPaid: true, expDue: true, dues: false, salOver: false, iowePaid: true, ioweDue: true };
  try { f0 = { ...f0, ...JSON.parse(localStorage.getItem('ownerCostFilter3') || '{}') }; } catch {}
  let excl = { sal: [], cat: [] };
  try { excl = { ...excl, ...JSON.parse(localStorage.getItem('ownerCostExclude') || '{}') }; } catch {}
  const admins = people.filter((p) => p.role === 'admin');
  v.innerHTML = `
    <div class="card" data-sec="money">
      <div class="row between"><h2 style="margin:0">💰 Costs &amp; profit</h2>${monthPicker('o')}</div>
      ${c.profitEntered != null ? `<div class="notice ok" style="margin-top:.6rem">Profit for ${esc(fmtMonth(S.month))} was typed in: <b>${c.profitEntered < 0 ? '−' : ''}${money(Math.abs(c.profitEntered))}</b> (shown below instead of a calculation).</div>` : ''}
      <div class="cost-filter">
        <div class="small muted">Count in the total:</div>
        <label class="cf"><input type="checkbox" data-f="salEntered" ${f0.salEntered ? 'checked' : ''}><span>Salaries paid (typed for this month)</span><b>${money(c.salariesEntered)}</b></label>
        <label class="cf"><input type="checkbox" data-f="partsPaid" ${f0.partsPaid ? 'checked' : ''}><span>Salaries paid this month${c.forMonth && c.forMonth !== c.month ? ` (for ${esc(fmtMonth(c.forMonth))})` : ''}</span><b>${money(c.partsPaid)}</b></label>
        <label class="cf"><input type="checkbox" data-f="partsDue" ${f0.partsDue ? 'checked' : ''}><span>Salaries not paid yet${c.forMonth && c.forMonth !== c.month ? ` (for ${esc(fmtMonth(c.forMonth))})` : ''}</span><b>${money(c.partsDue)}</b></label>
        <label class="cf"><input type="checkbox" data-f="expPaid" ${f0.expPaid ? 'checked' : ''}><span>Office expenses paid</span><b>${money(c.expPaid)}</b></label>
        <label class="cf"><input type="checkbox" data-f="expDue" ${f0.expDue ? 'checked' : ''}><span>Office expenses due (this month)</span><b>${money(c.expDue)}</b></label>
 ${c.iowe && (c.iowe.paid || c.iowe.due) ? `<label class="cf"><input type="checkbox" data-f="iowePaid" ${f0.iowePaid ? 'checked' : ''}><span>💳 Paid back to Raheel (I owe)</span><b>${money(c.iowe.paid)}</b></label>
        <label class="cf"><input type="checkbox" data-f="ioweDue" ${f0.ioweDue ? 'checked' : ''}><span>💳 Pay-back to Raheel still to pay this month</span><b>${money(c.iowe.due)}</b></label>` : ''}
        <label class="cf"><input type="checkbox" data-f="dues" ${f0.dues ? 'checked' : ''}><span>Expense dues from earlier months</span><b>${money(c.olderDuesTotal)}</b></label>
        <label class="cf"><input type="checkbox" data-f="salOver" ${f0.salOver ? 'checked' : ''}><span>⚠️ Salaries overdue (earlier months, not paid)</span><b>${money(c.salaryOverdueTotal)}</b></label>
      </div>
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat"><div class="v money" id="costTotal"></div><div class="l">Total cost (ticked)</div></div>
        <div class="stat info"><div class="v money">${money(c.revenue)}</div><div class="l">Project income</div></div>
        <div class="stat" id="profitBox"><div class="v money" id="profit"></div><div class="l" id="profitLbl">Profit</div></div>
        <div class="stat ${c.duesTotal ? 'warn' : ''}"><div class="v money">${money(c.duesTotal)}</div><div class="l">All expense dues (${c.duesCount})</div></div>
        ${c.salaryOverdueTotal ? `<div class="stat bad"><div class="v money">${money(c.salaryOverdueTotal)}</div><div class="l">Salaries overdue</div></div>` : ''}
      </div>
      ${c.salaryOverdueTotal ? `<div class="notice bad small" style="margin-top:.5rem"><b>⚠️ Salaries still unpaid from earlier months:</b><br>${c.salaryOverdue.map((x) => `${esc(x.name)} – ${esc(fmtMonth(x.month))}: <b>${money(x.amount)}</b>`).join('<br>')}<br><span class="muted">Mark them paid in 💵 Salary payments (that month).</span></div>` : ''}
      <div>
      </div>
      ${!c.salariesEntered ? `<div class="small muted" style="margin-top:.5rem">Type the salaries you paid this month in <b>✏️ Figures</b> below.</div>` : ''}
      ${Object.keys(c.byCategory).length || c.extraExpenses ? `<h3 style="margin-top:1rem">Office expenses by type</h3>
      <div class="pick-list">${Object.entries(c.byCategory).sort((a, b) => b[1].total - a[1].total).map(([k, a]) => `<label class="pick"><input type="checkbox" data-cat="${esc(k)}" ${excl.cat.includes(k) ? '' : 'checked'}>
        <span><b>${esc(k)}</b><br><span class="small muted">paid ${money(a.paid)} · due ${money(a.due)}</span></span><b class="money">${money(a.total)}</b><span></span></label>`).join('')}
        ${c.extraExpenses ? `<label class="pick"><input type="checkbox" data-cat="__extra" ${excl.cat.includes('__extra') ? '' : 'checked'}><span><b>Extra (figures for this month)</b><br><span class="small muted">counted as paid</span></span><b class="money">${money(c.extraExpenses)}</b><span></span></label>` : ''}</div>` : ''}
      <details class="month-fig" ${Object.keys(c.figures || {}).length ? 'open' : ''}>
        <summary>✏️ Figures for ${esc(fmtMonth(S.month))} <span class="small muted">(old months, or anything not entered day by day)</span></summary>
        <form id="mfForm">
          <p class="small muted">Salaries paid, expenses and income for the month. Project tasks/hours are <b>added</b> to anything recorded day by day; income uses each project's rate (set below). For an old month you can simply type the profit.</p>
          ${c.projects.map((p) => { const v = c.figures?.projects?.[p.id] || {}; return `<div class="mf-row" data-pid="${esc(p.id)}"><b>${esc(p.name)}</b>
            <label><span>${esc(p.unit)}</span><input type="number" min="0" step="0.5" name="u" value="${v.units || ''}" placeholder="0"></label>
            <label><span>hours</span><input ${HM_ATTR} name="h" value="${v.hours ? fmtHM(v.hours) : ''}"></label></div>`; }).join('')}
          <div class="fields" style="margin-top:.4rem">
            <div><label>Salaries paid this month (Rs)</label><input type="number" min="0" name="salaries" value="${c.figures?.salaries ?? ''}" placeholder="0"></div>
            <div><label>Extra office expenses (Rs)</label><input type="number" min="0" name="expenses" value="${c.figures?.expenses ?? ''}" placeholder="0"></div>
            <div class="full"><label>Other income (Rs)</label><input type="number" min="0" name="extraIncome" value="${c.figures?.extraIncome ?? ''}" placeholder="0"></div>
            <div class="full"><label>Profit for this month (Rs) — only if you just know the profit</label><input type="number" name="profit" value="${c.figures?.profit ?? ''}" placeholder="leave empty to calculate"></div>
          </div>
          <div class="row" style="margin-top:.6rem"><button style="flex:1">Save figures</button><button type="button" class="ghost" id="mfClear">Clear</button></div>
        </form>
      </details>
      <button class="secondary block" id="goExp" style="margin-top:.7rem">💸 Open expenses &amp; dues</button>
    </div>
    <div class="card" data-sec="salaries"><div class="row between"><h2 style="margin:0">💵 Salary payments</h2>${monthPicker('o2')}</div>
      ${sp.forMonth && sp.forMonth !== sp.month ? `<div class="notice small" style="margin:.4rem 0">Salaries <b>paid in ${esc(fmtMonth(sp.month))}</b> – for <b>${esc(fmtMonth(sp.forMonth))}</b>'s work. They count as ${esc(fmtMonth(sp.month))}'s cost.</div>` : ''}
      <p class="small muted">Each person's salary for last month appears here at the start of the month. Tick it when it is paid (Raheel: part from the dispatch client, part from you).</p>
      <div class="row" style="gap:.4rem;flex-wrap:nowrap;margin-bottom:.4rem"><select id="splitWho">${people.filter((p) => p.role !== 'owner').map((p) => `<option value="${esc(p.username)}">${esc(p.name)}</option>`).join('')}</select><button class="secondary sm" id="splitAdd" style="white-space:nowrap">+ Track salary</button></div>
      <div class="grid stats"><div class="stat ok"><div class="v money">${money(sp.paid)}</div><div class="l">Paid</div></div><div class="stat ${sp.due ? 'warn' : ''}"><div class="v money">${money(sp.due)}</div><div class="l">Still due</div></div></div>
      ${sp.people.map((x) => `<div class="pay-person">
        <div class="row between"><b>${esc(x.name)}${x.role === 'admin' ? ' <span class="pill off">admin</span>' : ''}</b><span class="small">salary <b>${money(x.net)}</b> · ${x.due ? `<span style="color:var(--warn)">due ${money(x.due)}</span>` : '<span style="color:var(--ok)">fully paid ✓</span>'}</span></div>
        ${x.parts.length ? x.parts.map((pt) => `<div class="pay-part">
            <label class="inline-check"><input type="checkbox" data-paypart="${pt.id}" ${pt.status === 'paid' ? 'checked' : ''}> <b>${money(pt.amount)}</b>&nbsp;· ${esc(pt.payer)}</label>
            <button class="ghost sm" style="color:var(--bad)" data-delpart="${pt.id}" aria-label="Remove part">✕</button>
            <span class="small muted pay-meta">${pt.status === 'paid' && pt.paidAt ? '✓ paid ' + esc(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short' }).format(pt.paidAt)) : pt.dueDate ? 'comes ' + esc(fmtDate(pt.dueDate, { day: 'numeric', month: 'short' })) : 'due'}${pt.note ? ' · ' + esc(pt.note) : ''}</span></div>`).join('')
          : `<div class="pay-part"><label class="inline-check"><input type="checkbox" data-payfull="${esc(x.username)}" data-amt="${x.net}"> <b>${money(x.net)}</b>&nbsp;· Owner (full salary)</label><span></span><span class="small muted pay-meta">due</span></div>`}
        ${x.parts.length && x.unplanned ? `<div class="small" style="color:var(--warn)">Not planned yet: ${money(x.unplanned)}</div>` : ''}
        <button class="ghost sm" data-addpart="${esc(x.username)}" data-left="${x.parts.length ? x.unplanned : x.net}">+ Add / split payment</button>
      </div>`).join('') || '<p class="muted">No split salaries this month.</p>'}
    </div>
    <div class="card" data-sec="income"><h2>📁 Project income (only you see this)</h2>
      <p class="small muted" style="margin-top:0">Income = completed tasks × rate, or hours worked × hourly rate, + fixed monthly amount. Change any project here; you can also correct the daily work of any past month (Daily work tab).</p>
      ${c.projects.map((p) => `<form class="proj-inc" data-pid="${esc(p.id)}">
        <div class="row between"><b>${esc(p.name)}</b><span class="small">${num(p.units)} ${esc(p.unit)} · ${fmtHM(p.hours)} h → <b>${money(p.revenue)}</b></span></div>
        ${p.fixed ? `<label class="inline-check small fixed-rec"><input type="checkbox" data-fixedrec="${esc(p.id)}" ${p.fixedReceived ? 'checked' : ''}> Fixed ${money(p.fixed)} for ${esc(fmtMonth(S.month))} <b>${p.fixedReceived ? 'received ✓ (counted)' : 'not received yet (not counted)'}</b></label>` : ''}
        <div class="fields">
          <div class="full"><label>Paid by the client</label><select name="billing"><option value="unit" ${p.billing !== 'hour' ? 'selected' : ''}>Per task / ${esc(p.unit.replace(/s$/, ''))}</option><option value="hour" ${p.billing === 'hour' ? 'selected' : ''}>Per hour worked</option></select></div>
          <div class="bill-unit"><label>Rs per ${esc(p.unit.replace(/s$/, ''))}</label><input type="number" name="incomePerUnit" min="0" step="0.01" value="${p.incomePerUnit || ''}" placeholder="0"></div>
          <div class="bill-hour"><label>Rs per hour</label><input type="number" name="incomePerHour" min="0" step="0.01" value="${p.incomePerHour || ''}" placeholder="0"></div>
          <div><label>Fixed per month (Rs)</label><input type="number" name="monthlyIncome" min="0" step="1" value="${p.monthlyIncome || ''}" placeholder="0"></div>
          <div><label>Fixed income starts from</label><input type="month" name="incomeFrom" value="${p.incomeFrom || ''}"></div>
          <div class="bill-hour"><label>Value per hour (Rs) <span class="small muted">value board only</span></label><input type="number" name="valuePerHour" min="0" step="0.01" value="${p.valuePerHour || ''}" placeholder="same as Rs per hour"></div></div>
        <button class="secondary sm" style="margin-top:.4rem">Save</button></form>`).join('') || '<p class="muted">No projects yet.</p>'}
    </div>
    <div class="card" data-sec="income"><h2>🧮 Profit calculator</h2>
      <p class="small muted" style="margin-top:0">Try numbers to predict profit. Uses each project's rate. Nothing is saved.</p>
      <div class="calc-rows">${c.projects.map((p) => `<div class="calc-row" data-cp="${esc(p.id)}">
        <div><b>${esc(p.name)}</b><div class="small muted">${p.billing === 'hour' ? `Rs ${num(p.incomePerHour)}/hour` : `Rs ${num(p.incomePerUnit)}/${esc(p.unit.replace(/s$/, ''))}`}${p.monthlyIncome ? ` + Rs ${num(p.monthlyIncome)}/month${p.incomeFrom ? ' from ' + esc(fmtMonth(p.incomeFrom)) : ''}` : ''}${p.prepaidHours ? `<br>💳 Prepaid this month: ${num(p.prepaidHours)} h fixed` : ''}</div></div>
        <label><span>${p.billing === 'hour' ? 'hours (11:20)' : esc(p.unit)}</span>${p.billing === 'hour' ? `<input ${HM_ATTR} data-q>` : '<input type="number" min="0" step="0.5" data-q placeholder="0">'}</label>
        <label><span>months</span><input type="number" min="0" step="1" data-mo placeholder="1"></label>
        <b class="money" data-amt>Rs 0</b></div>`).join('')}</div>
      <div class="fields" style="margin-top:.5rem">
        <div><label>Salaries (Rs)</label><input type="number" min="0" id="calcSal" placeholder="0"></div>
        <div><label>Office expenses (Rs)</label><input type="number" min="0" id="calcExp" placeholder="0"></div>
      </div>
      <div class="grid stats" style="margin-top:.6rem"><div class="stat info"><div class="v money" id="calcInc">Rs 0</div><div class="l">Income</div></div><div class="stat" id="calcPBox"><div class="v money" id="calcProfit">Rs 0</div><div class="l">Predicted profit</div></div></div>
    </div>
    <div class="card" data-sec="people"><h2>👥 People &amp; admin</h2>
      <p class="small muted" style="margin-top:0">Choose who is the admin. Staff salaries are set in Staff → Manage; admin salary here.</p>
      <ul class="list">${people.map((p) => `<li class="row between"><span><b>${esc(p.name)}</b> <span class="small muted">@${esc(p.username)}</span><br><span class="pill ${p.role === 'admin' ? 'in' : 'off'}">${p.role === 'admin' ? 'admin' : 'staff'}</span></span>
        <button class="${p.role === 'admin' ? 'ghost' : 'secondary'} sm" data-role="${esc(p.username)}" data-to="${p.role === 'admin' ? 'user' : 'admin'}">${p.role === 'admin' ? 'Make staff' : 'Make admin'}</button></li>`).join('')}</ul>
    </div>
    ${admins.map((adm) => `<div class="card" data-sec="people"><h2>👤 Admin: ${esc(adm.name)}</h2>
      <div class="row between"><span>@${esc(adm.username)} · ${adm.active ? '<span class="pill present">active</span>' : '<span class="pill absent">blocked</span>'}</span>
        <button class="secondary sm" data-admtoggle="${esc(adm.username)}" data-active="${adm.active ? 1 : 0}">${adm.active ? 'Block login' : 'Allow login'}</button></div>
      <form class="adm-form" data-u="${esc(adm.username)}" style="margin-top:.6rem"><div class="fields">
        <div><label>Monthly salary (Rs)</label><input type="number" name="salary" min="0" step="1" value="${adm.salary || 0}"></div>
        <div><label>New password</label><input name="password" minlength="6" autocomplete="new-password" placeholder="leave empty to keep"></div></div>
        <button class="block" style="margin-top:.5rem">Save admin</button></form></div>`).join('')}
    <div class="card" data-sec="people"><h2>🛡 What the admin can do</h2>
      <p class="small muted" style="margin-top:0">Untick anything the admin should not do. Projects and profit are yours only unless you tick “projects”. You can always do everything.</p>
      <div class="perm-list">${Object.entries(pm.labels).map(([k, label]) => `<label class="perm"><input type="checkbox" data-perm="${k}" ${pm.perms[k] ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>
    </div>`;
  bindMonthPicker(v, renderView);
  const recalc = () => {
    const f = {}; v.querySelectorAll('[data-f]').forEach((x) => { f[x.dataset.f] = x.checked; });
    const ex = { sal: [], cat: [...v.querySelectorAll('[data-cat]:not(:checked)')].map((x) => x.dataset.cat) };
    try { localStorage.setItem('ownerCostFilter3', JSON.stringify(f)); localStorage.setItem('ownerCostExclude', JSON.stringify(ex)); } catch {}
    const sal = (f.salEntered ? c.salariesEntered : 0) + (f.partsPaid ? c.partsPaid : 0) + (f.partsDue ? c.partsDue : 0);
    // office expenses: per ticked type (paid part and/or due part) + extra whole-month figure (paid)
    const exp = Object.entries(c.byCategory).filter(([k]) => !ex.cat.includes(k)).reduce((a, [, x]) => a + (f.expPaid ? x.paid : 0) + (f.expDue ? x.due : 0), 0)
      + (c.extraExpenses && !ex.cat.includes('__extra') && f.expPaid ? c.extraExpenses : 0);
    const total = sal + exp + (f.iowePaid ? c.iowe?.paid || 0 : 0) + (f.ioweDue ? c.iowe?.due || 0 : 0) + (f.dues ? c.olderDuesTotal : 0) + (f.salOver ? c.salaryOverdueTotal || 0 : 0);
    const profit = c.profitEntered != null ? c.profitEntered : c.revenue - total;
    v.querySelector('#profitLbl').textContent = c.profitEntered != null ? 'Profit (typed in)' : 'Profit';
    v.querySelector('#costTotal').textContent = money(total);
    v.querySelector('#profit').textContent = (profit < 0 ? '−' : '') + money(Math.abs(profit));
    v.querySelector('#profitBox').className = 'stat ' + (profit >= 0 ? 'ok' : 'bad');
  };
  v.querySelectorAll('[data-f], [data-cat]').forEach((x) => x.onchange = recalc); recalc();
  v.querySelectorAll('[data-editsal]').forEach((b) => b.onclick = (ev) => { // (per-person salary list no longer shown)
    ev.preventDefault(); ev.stopPropagation();
    const x = c.staff.find((y) => y.username === b.dataset.editsal);
    const normal = people.find((y) => y.username === x.username)?.salary ?? x.salary;
    openModal(`<h2>${esc(x.name)} · ${esc(fmtMonth(S.month))}</h2>
      <p class="small muted">Salary for <b>this month only</b> (e.g. it was different before). Normal salary: ${money(normal)}. Late/absent cuts are worked out on this amount.</p>
      <form id="msf"><label>Salary for ${esc(fmtMonth(S.month))} (Rs)</label><input type="number" name="amount" min="0" step="1" value="${x.salary}" required>
        <div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Save for this month</button></div>
        ${x.monthOnly ? '<button type="button" class="ghost block" id="msReset" style="margin-top:.4rem">Use normal salary</button>' : ''}</form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#msf');
      f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:not([type=button])'), async () => { await api('/api/owner/month-salary', { method: 'PUT', body: { username: x.username, month: S.month, amount: Number(formData(f).amount) } }); closeModal(); toast('Salary for this month saved'); renderView(); }); };
      m.querySelector('#msReset')?.addEventListener('click', (e) => withBtn(e.target, async () => { await api('/api/owner/month-salary', { method: 'PUT', body: { username: x.username, month: S.month, amount: null } }); closeModal(); toast('Back to normal salary'); renderView(); }));
    });
  });
  v.querySelector('#goExp').onclick = () => { S.ownerSub = 'expenses'; renderView(); };
  v.querySelectorAll('[data-fixedrec]').forEach((cb) => cb.onchange = async () => {
    try { await api('/api/owner/fixed-received', { method: 'PUT', body: { projectId: cb.dataset.fixedrec, month: S.month, received: cb.checked } }); toast(cb.checked ? 'Marked received – added to income' : 'Marked not received'); renderView(); }
    catch (e) { cb.checked = !cb.checked; toast(e.message, true); }
  });
  // profit calculator (remembered on this device, not saved to the server)
  const calcKey = 'ownerProfitCalc';
  let cs = {}; try { cs = JSON.parse(localStorage.getItem(calcKey) || '{}'); } catch {}
  const calc = () => {
    let inc = 0; const st = { rows: {}, sal: v.querySelector('#calcSal').value, exp: v.querySelector('#calcExp').value };
    v.querySelectorAll('[data-cp]').forEach((row) => {
      const p = c.projects.find((x) => x.id === row.dataset.cp);
      const qIn = row.querySelector('[data-q]').value; const q = p.billing === 'hour' ? (parseHM(qIn) || 0) : Number(qIn || 0); const moRaw = row.querySelector('[data-mo]').value; const mo = moRaw === '' ? (q ? 1 : 0) : Number(moRaw);
      const amt = q * (p.billing === 'hour' ? p.incomePerHour : p.incomePerUnit) + mo * (p.monthlyIncome || 0);
      row.querySelector('[data-amt]').textContent = money(amt); inc += amt;
      st.rows[p.id] = { q: row.querySelector('[data-q]').value, mo: moRaw };
    });
    const pr = inc - Number(st.sal || 0) - Number(st.exp || 0);
    v.querySelector('#calcInc').textContent = money(inc);
    v.querySelector('#calcProfit').textContent = (pr < 0 ? '−' : '') + money(Math.abs(pr));
    v.querySelector('#calcPBox').className = 'stat ' + (pr >= 0 ? 'ok' : 'bad');
    try { localStorage.setItem(calcKey, JSON.stringify(st)); } catch {}
  };
  v.querySelectorAll('[data-cp]').forEach((row) => { const r0 = cs.rows?.[row.dataset.cp] || {}; row.querySelector('[data-q]').value = r0.q || ''; row.querySelector('[data-mo]').value = r0.mo || ''; });
  v.querySelector('#calcSal').value = cs.sal || ''; v.querySelector('#calcExp').value = cs.exp || '';
  v.querySelectorAll('[data-q], [data-mo], #calcSal, #calcExp').forEach((i) => i.addEventListener('input', calc)); calc();
  const mf = v.querySelector('#mfForm');
  mf.onsubmit = (e) => { e.preventDefault(); withBtn(mf.querySelector('button'), async () => {
    const projects = {};
    mf.querySelectorAll('.mf-row').forEach((r) => { projects[r.dataset.pid] = { units: r.querySelector('[name=u]').value, hours: r.querySelector('[name=h]').value }; });
    const d = formData(mf);
    await api('/api/owner/month-figures', { method: 'PUT', body: { month: S.month, projects, salaries: d.salaries, expenses: d.expenses, extraIncome: d.extraIncome, profit: d.profit } });
    toast('Figures saved'); renderView();
  }); };
  mf.querySelector('#mfClear').onclick = () => { if (confirm('Clear the figures entered for this month?')) withBtn(mf.querySelector('#mfClear'), async () => { await api('/api/owner/month-figures', { method: 'PUT', body: { month: S.month } }); toast('Cleared'); renderView(); }); };
  // salary payment parts
  v.querySelectorAll('[data-paypart]').forEach((c2) => c2.onchange = async () => {
    c2.disabled = true;
    try { await api('/api/owner/salary-pays/' + c2.dataset.paypart, { method: 'PUT', body: { status: c2.checked ? 'paid' : 'due' } }); toast(c2.checked ? 'Marked paid' : 'Marked due'); renderView(); }
    catch (e) { toast(e.message, true); c2.checked = !c2.checked; c2.disabled = false; }
  });
  v.querySelectorAll('[data-payfull]').forEach((c2) => c2.onchange = () => withBtn(c2, async () => {
    await api('/api/owner/salary-pays', { method: 'POST', body: { username: c2.dataset.payfull, month: S.month, amount: Number(c2.dataset.amt), payer: 'Owner', status: 'paid' } });
    toast('Salary marked paid'); renderView();
  }));
  v.querySelectorAll('[data-delpart]').forEach((b) => b.onclick = () => { if (confirm('Remove this payment part?')) withBtn(b, async () => { await api('/api/owner/salary-pays/' + b.dataset.delpart, { method: 'DELETE' }); toast('Removed'); renderView(); }); });
  v.querySelector('#splitAdd').onclick = () => {
    const un = v.querySelector('#splitWho').value; const p0 = people.find((y) => y.username === un);
    const fake = document.createElement('button'); fake.dataset.addpart = un; fake.dataset.left = '';
    sp.people.push({ username: un, name: p0.name, net: 0, parts: [], unplanned: 0 });
    addPart(fake);
  };
  const addPart = (b) => {
    const x = sp.people.find((y) => y.username === b.dataset.addpart);
    openModal(`<h2>Salary payment · ${esc(x.name)}</h2><p class="small muted">${esc(fmtMonth(S.month))}${x.net ? ' · salary ' + money(x.net) : ''}</p>
      <form id="ppf"><div class="fields">
        <div><label>Amount (Rs)</label><input type="number" name="amount" min="1" step="1" value="${Number(b.dataset.left) || ''}" required></div>
        <div><label>Paid by</label><input name="payer" list="payers" value="Owner" required><datalist id="payers"><option value="Owner"><option value="Third party"><option value="Bank transfer"><option value="Cash"></datalist></div>
        <div class="full"><label>Note</label><input name="note" maxlength="200" placeholder="e.g. deposited by …"></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="paid"> Already paid</label></div>
      </div><div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Add</button></div></form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#ppf');
      f.onsubmit = (ev) => { ev.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => {
        const d = formData(f);
        await api('/api/owner/salary-pays', { method: 'POST', body: { username: x.username, month: S.month, amount: Number(d.amount), payer: d.payer, note: d.note, status: d.paid ? 'paid' : 'due' } });
        closeModal(); toast('Payment part added'); renderView();
      }); };
    });
  };
  v.querySelectorAll('[data-addpart]').forEach((b) => b.onclick = () => addPart(b));
  v.querySelectorAll('.proj-inc').forEach((f) => {
    const sync = () => { const h = f.querySelector('[name=billing]').value === 'hour'; f.querySelector('.bill-unit').classList.toggle('hidden', h); f.querySelectorAll('.bill-hour').forEach((x) => x.classList.toggle('hidden', !h)); };
    f.querySelector('[name=billing]').onchange = sync; sync();
    f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button'), async () => { const x = formData(f); await api('/api/owner/project-income', { method: 'PUT', body: { projectId: f.dataset.pid, billing: x.billing, incomePerUnit: Number(x.incomePerUnit || 0), incomePerHour: Number(x.incomePerHour || 0), monthlyIncome: Number(x.monthlyIncome || 0), incomeFrom: x.incomeFrom || '', valuePerHour: Number(x.valuePerHour || 0) } }); toast('Income saved'); renderView(); }); };
  });
  v.querySelectorAll('[data-role]').forEach((b) => b.onclick = () => {
    const toAdmin = b.dataset.to === 'admin'; const who = people.find((p) => p.username === b.dataset.role);
    if (!confirm(toAdmin ? `Make ${who.name} an admin? They will log in again and get the admin screens.` : `Make ${who.name} staff again? They lose admin access.`)) return;
    withBtn(b, async () => {
      try { await api('/api/owner/role', { method: 'PUT', body: { username: who.username, role: b.dataset.to } }); }
      catch (e) { if (!/only admin/i.test(e.message) || !confirm(e.message + '\n\nContinue anyway?')) throw e; await api('/api/owner/role', { method: 'PUT', body: { username: who.username, role: b.dataset.to, force: true } }); }
      toast(toAdmin ? `${who.name} is now an admin` : `${who.name} is staff again`); renderView();
    });
  });
  v.querySelectorAll('[data-admtoggle]').forEach((b) => b.onclick = () => withBtn(b, async () => { const on = b.dataset.active === '1'; await api('/api/owner/admin', { method: 'PUT', body: { username: b.dataset.admtoggle, active: !on } }); toast(on ? 'Login blocked' : 'Login allowed'); renderView(); }));
  v.querySelectorAll('.adm-form').forEach((f) => f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button'), async () => { const x = formData(f); await api('/api/owner/admin', { method: 'PUT', body: { username: f.dataset.u, salary: Number(x.salary || 0), ...(x.password ? { password: x.password } : {}) } }); toast(x.password ? 'Saved — admin must log in again' : 'Saved'); renderView(); }); });
  v.querySelectorAll('[data-perm]').forEach((c2) => c2.onchange = async () => {
    try { await api('/api/owner/perms', { method: 'PUT', body: { [c2.dataset.perm]: c2.checked } }); toast(c2.checked ? 'Admin allowed' : 'Admin not allowed'); }
    catch (e) { toast(e.message, true); c2.checked = !c2.checked; }
  });
}

async function storageCard(box) {
  const r = await api('/api/owner/storage').catch(() => null); if (!r) return;
  const mb = (b) => (b / 1048576 < 1 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const pct = Math.min(100, (r.used / r.limit) * 100);
  const label = { app_state: 'Attendance, work, money, settings', chat_messages: 'Chat (pictures & voice kept 30 days)', avatars: 'Profile photos', notif_log: 'Notification history (90 days)', chat_receipts: 'Delivered / seen ticks', presence: 'Online status', voice_people: 'Voice room', voice_signals: 'Voice room' };
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💾 Storage</h2><span class="small muted">${r.local ? 'this server' : 'database'}</span></div>
    <div class="row between" style="margin-top:.4rem"><b>${mb(r.used)} used</b><span class="small muted">of ${mb(r.limit)} free plan · <b>${mb(Math.max(0, r.limit - r.used))} left</b></span></div>
    <div class="vbar" style="height:10px"><i style="width:${Math.max(1, pct)}%;${pct > 80 ? 'background:var(--bad)' : ''}"></i></div>
    <div class="small" style="margin:.5rem 0">🛡 <b>Important data is protected:</b> work, attendance, salaries, profit, side deals and loans are backed up <b>every day</b> (${(r.backups || []).length} backup${(r.backups || []).length === 1 ? '' : 's'} kept${r.backups?.[0] ? `, latest ${esc(fmtDate(r.backups[0], { day: 'numeric', month: 'short' }))}` : ''}). If space ever gets low, only old chat pictures/voice, notifications and ticks are cleared – never your work or money.</div>
    ${r.guard ? `<div class="small muted">Last space clean-up ${esc(chatTime(r.guard.at))}: ${esc(r.guard.trimmed.join(', '))}</div>` : ''}
    <a class="btn secondary" href="/api/owner/backup" download style="margin:.3rem 0 .5rem;display:block;text-align:center">⬇ Download backup (keep a copy on your phone / PC)</a>
    ${r.parts.length ? `<details class="small"><summary>What uses the space</summary>${r.parts.filter((x) => x.bytes > 8192).map((x) => `<div class="row between"><span>${esc(label[x.name] || x.name)}</span><span>${mb(x.bytes)}</span></div>`).join('')}</details>` : ''}</div>`;
}
async function relayCard(box) {
  const r = await api('/api/voice/relay').catch(() => null); if (!r) return;
  const turn = r.servers.find((x) => [].concat(x.urls).some((u) => String(u).startsWith('turn'))) || {};
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🎧 Voice relay</h2><span class="pill ${r.servers.length ? 'present' : 'absent'}">${r.servers.length ? 'On' : 'Off'}</span></div>
    <p class="small muted">Needed when people are on different internet / mobile networks, so the voice room can connect everyone. Only you set this once; everyone gets it when they join. Free providers: <b>expressturn.com</b> or <b>metered.ca</b>.</p>
    <label>Server (TURN address)</label><input id="rlUrl" placeholder="turn:relay1.expressturn.com:3478" value="${esc([].concat(turn.urls || [])[0] || '')}">
    <div class="fields" style="margin-top:.4rem"><div><label>Username</label><input id="rlUser" autocomplete="off" value="${esc(turn.username || '')}"></div>
      <div><label>Password</label><input id="rlPass" autocomplete="off" value="${esc(turn.credential || '')}"></div></div>
    <details class="small" style="margin-top:.4rem"><summary>…or paste a full iceServers list (metered.ca)</summary>
      <textarea id="relayTxt" rows="4" placeholder='[{"urls":"turn:...","username":"...","credential":"..."}]' style="font-family:monospace;font-size:.78rem"></textarea></details>
    <div class="grid" style="margin-top:.5rem"><button id="relaySave">Save relay</button>${r.servers.length ? '<button class="ghost" id="relayClear">Remove</button>' : ''}</div></div>`;
  const save = (val) => withBtn(box.querySelector('#relaySave'), async () => { const x = await api('/api/voice/relay', { method: 'PUT', body: { servers: val } }); toast(x.servers.length ? 'Relay saved – everyone just rejoins the voice room' : 'Relay removed'); relayCard(box); });
  box.querySelector('#relaySave').onclick = () => {
    const pasted = box.querySelector('#relayTxt').value.trim();
    if (pasted) return save(pasted);
    let url = box.querySelector('#rlUrl').value.trim(); const u = box.querySelector('#rlUser').value.trim(), pw = box.querySelector('#rlPass').value.trim();
    if (!url) return toast('Type the server address', true);
    if (!/^(turns?|stun):/.test(url)) url = 'turn:' + url;
    const list = [{ urls: url, username: u, credential: pw }];
    if (/^turn:/.test(url) && !/transport=/.test(url)) list[0].urls = [url, url + '?transport=tcp'];
    save(list);
  };
  box.querySelector('#relayClear')?.addEventListener('click', () => save(''));
}
/* ---------- badge shout-outs (owner): approve -> posted in the AGM Group ---------- */
function shareBadgeModal({ title, text, agm, go }) {
  openModal(`<h2>🏅 ${esc(title)}</h2>
    <p class="small muted">This goes to <b>${esc(agm || 'AGM Group')}</b> from you, so everyone sees it${agm ? '' : ' (the group will be created with everyone)'}. The person is @mentioned. You can change the text.</p>
    <textarea id="soTxt" rows="5" maxlength="2000">${esc(text)}</textarea>
    <div class="grid" style="margin-top:.6rem"><button id="soGo">✅ Approve &amp; post</button><button class="secondary" id="soX">Cancel</button></div>`, (m) => {
    m.querySelector('#soX').onclick = closeModal;
    m.querySelector('#soGo').onclick = (e) => withBtn(e.target, async () => { const r = await go(m.querySelector('#soTxt').value); closeModal(); confetti(); toast(`Posted in ${r.group} 🎉`); });
  });
}
async function shoutoutsCard(box, { onlyPending = false } = {}) {
  let r; try { r = await api('/api/owner/shoutouts'); } catch { return; }
  if (onlyPending && !r.pending.length) { box.innerHTML = ''; return; }
  const key = (x) => `${x.username}|${x.badge.id}`;
  const row = (x, pend) => `<li>${userDp({ username: x.username, name: x.name, photoAt: x.photoAt }, 42)}
    <div class="so-mid"><b>${esc(x.name)}</b> ${pend ? 'earned' : 'has'} <b>${x.badge.icon} ${esc(x.badge.name)}</b><div class="small muted">${esc(x.badge.how)}</div></div>
    ${pend ? `<div class="so-btns"><button class="sm" data-sopost="${esc(key(x))}">📣 Give &amp; post</button><button class="secondary sm" data-sogive="${esc(key(x))}">🏅 Give</button><button class="ghost sm" data-soskip="${esc(key(x))}">Skip</button></div>`
      : x.posted ? '<span class="small ok-t">✅ posted</span>' : `<button class="ghost sm" data-sopost="${esc(key(x))}">📣 Post</button>`}</li>`;
  box.innerHTML = `<div class="card so-card"><div class="row between"><h2 style="margin:0">🏅 Badges waiting for you</h2>${r.pending.length ? `<span class="wa-badge">${r.pending.length}</span>` : ''}</div>
    <div class="small muted" style="margin:.2rem 0 .5rem">Staff only see a badge after you give it. <b>🏅 Give</b> = they get it quietly · <b>📣 Give &amp; post</b> = they get it and everyone is told in <b>${esc(r.agm || 'AGM Group')}</b> 👏</div>
    ${r.pending.length ? `<ul class="so-list">${r.pending.map((x) => row(x, true)).join('')}</ul>` : '<p class="muted small">Nothing waiting right now.</p>'}
    ${!onlyPending && r.done.length ? `<details style="margin-top:.4rem"><summary class="small">Badges already given (${r.done.length})</summary><ul class="so-list">${r.done.map((x) => row(x, false)).join('')}</ul></details>` : ''}</div>`;
  const find = (k) => [...r.pending, ...r.done].find((x) => key(x) === k);
  const send = (x, action, text) => api('/api/owner/shoutouts', { method: 'POST', body: { username: x.username, badgeId: x.badge.id, action, text } });
  box.querySelectorAll('[data-sopost]').forEach((b) => b.onclick = () => {
    const x = find(b.dataset.sopost);
    shareBadgeModal({ title: `${x.name} – ${x.badge.name}`, text: x.text || `🏅 Congratulations ${x.name}! 🎉\n${x.badge.icon} ${x.badge.name} — ${x.badge.how}.\nShabash, keep it up! 👏`, agm: r.agm,
      go: async (text) => { const res = await send(x, 'post', text); shoutoutsCard(box, { onlyPending }); return res; } });
  });
  box.querySelectorAll('[data-sogive]').forEach((b) => b.onclick = () => withBtn(b, async () => { const x = find(b.dataset.sogive); await send(x, 'give'); toast(`${x.badge.icon} Given to ${x.name}`); shoutoutsCard(box, { onlyPending }); }));
  box.querySelectorAll('[data-soskip]').forEach((b) => b.onclick = () => withBtn(b, async () => { await send(find(b.dataset.soskip), 'skip'); shoutoutsCard(box, { onlyPending }); }));
}
/* ---------- I owe: office costs staff paid from their own pocket (rent, food / tea, extras) – the owner pays them back later ---------- */
async function iOweView(box) {
  const r = await api('/api/owner/iowe');
  const d = (w) => (w ? esc(fmtDate(w, { day: 'numeric', month: 'short', year: 'numeric' })) : '');
  const card = (x) => `<div class="pv-card dl-card ${x.owe ? '' : 'muted'}">
    <div class="row between"><b>👤 ${esc(x.name)}</b><span class="v-profit ${x.owe ? 'warn-t' : 'ok-t'}">${x.owe ? money(x.owe) : '✅ nothing due'}</span></div>
    <div class="small muted">paid for the office ${money(x.total)}${x.paidBack ? ` · you paid back ${money(x.paidBack)}` : ''}</div>
    ${x.plan ? `<div class="small" style="margin-top:.3rem">📅 Plan: <b>${money(x.plan.amount)} a month</b> · this month: ${x.plan.dueMonth ? `<b class="warn-t">${money(x.plan.dueMonth)} to pay</b>` : x.owe ? '<b class="ok-t">✅ paid</b>' : '—'}${x.owe ? ` · about ${x.plan.monthsLeft} month${x.plan.monthsLeft === 1 ? '' : 's'} left` : ''} <button class="ghost sm" data-iwplan="${esc(x.id)}">change</button></div>` : `<button class="ghost sm" data-iwplan="${esc(x.id)}" style="padding-left:0">📅 Set a monthly amount</button>`}
    <details class="small" style="margin-top:.3rem"><summary>History (${x.spent.length + x.paid.length})</summary>
      ${[...x.spent.map((y) => ({ ...y, k: 'spent' })), ...x.paid.map((y) => ({ ...y, k: 'paid' }))].sort((a, b) => (a.when < b.when ? 1 : -1)).map((y) => `<div class="row between" style="gap:.4rem;padding:.15rem 0">
        <span>${y.k === 'spent' ? '🧾' : '💵'} ${d(y.when)} – ${y.k === 'spent' ? `${esc(x.name)} paid` : 'You paid back'} <b>${money(y.amount)}</b>${y.note ? ` · ${esc(y.note)}` : ''}</span>
        <button class="ghost sm" data-iwdel="${esc(x.id)}|${y.k}|${esc(y.id || '')}" aria-label="Remove">✕</button></div>`).join('') || '<div class="muted">Nothing yet</div>'}</details>
    <div class="row" style="gap:.35rem;margin-top:.4rem;flex-wrap:wrap"><button class="secondary sm" data-iwspent="${esc(x.id)}">+ ${esc(x.name)} paid an office cost</button><button class="sm" data-iwpaid="${esc(x.id)}">💵 I paid back</button></div>
  </div>`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💳 I owe</h2><button class="sm" id="iwAdd">+ Person</button></div>
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Office costs someone paid from their own pocket – rent, food / tea, extras – that you pay back when you have time.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat warn"><div class="v money">${money(r.total)}</div><div class="l">You still owe</div></div></div>
    ${r.people.length ? r.people.map(card).join('') : '<p class="muted">Nobody yet.</p>'}</div>`;
  const ask = (q, def = '') => { const a = prompt(q, def); if (!a) return null; const n = Number(String(a).replace(/[, ]/g, '')); if (!(n > 0)) { toast('Type an amount', true); return null; } return n; };
  box.querySelector('#iwAdd').onclick = () => { const name = prompt('Who paid for the office?', ''); if (!name) return; api('/api/owner/iowe', { method: 'POST', body: { name } }).then(() => iOweView(box)).catch((e) => toast(e.message, true)); };
  box.querySelectorAll('[data-iwspent]').forEach((b) => b.onclick = () => { const x = r.people.find((y) => y.id === b.dataset.iwspent);
    const n = ask(`How much did ${x.name} pay for the office? (Rs)`); if (!n) return; const note = prompt('What was it for? (rent, tea, food, …)', ''); if (!note) return;
    withBtn(b, async () => { await api(`/api/owner/iowe/${x.id}/spent`, { method: 'POST', body: { amount: n, note } }); toast('Added'); iOweView(box); }); });
  box.querySelectorAll('[data-iwpaid]').forEach((b) => b.onclick = () => { const x = r.people.find((y) => y.id === b.dataset.iwpaid);
    const n = ask(`How much did you pay back to ${x.name}? (Rs) – still owed: ${Math.round(x.owe).toLocaleString('en-PK')}`, String(Math.round(x.plan?.dueMonth || x.plan?.amount || x.owe))); if (!n) return;
    withBtn(b, async () => { await api(`/api/owner/iowe/${x.id}/paid`, { method: 'POST', body: { amount: n, note: prompt('Note (optional)', '') || '' } }); toast('Saved'); iOweView(box); }); });
  box.querySelectorAll('[data-iwplan]').forEach((b) => b.onclick = () => { const x = r.people.find((y) => y.id === b.dataset.iwplan);
    const a = prompt(`How much will you pay ${x.name} every month? (Rs, 0 = no plan)`, String(x.plan?.amount || 10000)); if (a === null) return;
    withBtn(b, async () => { await api(`/api/owner/iowe/${x.id}`, { method: 'PUT', body: { planAmount: Number(String(a).replace(/[, ]/g, '')) || 0 } }); toast('Saved'); iOweView(box); }); });
  box.querySelectorAll('[data-iwdel]').forEach((b) => b.onclick = () => { const [id, k, lid] = b.dataset.iwdel.split('|'); if (!lid || !confirm('Remove this line?')) return;
    withBtn(b, async () => { await api(`/api/owner/iowe/${id}/${k}/${lid}`, { method: 'DELETE' }); iOweView(box); }); });
}
/* ---------- loans given (owner): who owes him, approx or exact, daily reminder ---------- */
const monthTxt = (w) => (!w ? '' : w.length === 7 ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(w + '-15T12:00:00Z')) : fmtDate(w, { day: 'numeric', month: 'short', year: 'numeric' }));
async function loansView(box) {
  const r = await api('/api/owner/loans');
  const today = dayKey(Date.now() + (S.clockOffset || 0));
  const open = r.loans.filter((x) => !x.settled), done = r.loans.filter((x) => x.settled);
  const card = (l) => `<div class="pv-card dl-card ${l.settled ? 'muted' : ''}" data-ln="${esc(l.id)}">
    <div class="row between"><b>👤 ${esc(l.name)}</b><span class="v-profit ${l.settled ? 'ok-t' : 'warn-t'}">${l.settled ? '✅ settled' : `${l.hasApprox ? '~' : ''}${money(l.owed)}`}</span></div>
    <div class="small muted">${l.since ? `since ${esc(monthTxt(l.since))} · ` : ''}gave ${l.hasApprox ? '~' : ''}${money(l.total)}${l.paid ? ` · got back ${money(l.paid)}` : ''}${l.hasApprox ? ' · <i>some amounts are a guess</i>' : ''}</div>
    <div class="small">${l.given.map((g) => `${g.approx ? '≈ ' : ''}${money(g.amount)}${g.when ? ` (${esc(monthTxt(g.when))})` : ''}${g.note ? ` – ${esc(g.note)}` : ''}`).join(' · ')}</div>
    ${l.lastAskNote || l.askedAt ? `<div class="small muted">Last asked: ${l.askedAt ? esc(fmtDate(l.askedAt, { day: 'numeric', month: 'short' })) : ''}${l.lastAskNote ? ` – “${esc(l.lastAskNote)}”` : ''}</div>` : ''}
    ${l.settled ? '' : `<div class="row" style="gap:.35rem;margin-top:.4rem;flex-wrap:wrap" data-noopen>
      ${l.askedAt === today ? '<span class="pill present">✓ asked today</span>' : `<button class="sm" data-asked="${esc(l.id)}">✓ I asked today</button>`}
      ${l.wa ? `<a class="btn sm wa" style="padding:.3rem .7rem" href="${esc(waLink(l.wa, `Assalam o Alaikum ${l.name}, please send back the Rs ${Math.round(l.owed).toLocaleString('en-PK')} when you can. Thank you.`))}" rel="noopener">WhatsApp</a>` : ''}
      <button class="secondary sm" data-gotback="${esc(l.id)}">+ Got money back</button>${l.remind ? '' : '<span class="small muted">🔕 no reminder</span>'}</div>`}
  </div>`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💸 Loans given</h2><button class="sm" id="lnAdd">+ Add</button></div>
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Money you lent to people – exact or a guess – and a daily reminder to ask for it back.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat warn"><div class="v money">${r.totals.approx ? '~' : ''}${money(r.totals.owed)}</div><div class="l">Still owed to you</div></div><div class="stat"><div class="v">${r.totals.people}</div><div class="l">People</div></div></div>
    <label class="inline-check small" style="margin-bottom:.5rem"><input type="checkbox" id="lnRem" ${r.reminder.on ? 'checked' : ''}> Remind me every day at <select id="lnHour" style="width:auto;padding:.2rem .4rem;margin-left:.3rem">${[8, 9, 10, 11, 12, 14, 16, 18, 20].map((h) => `<option value="${h}" ${r.reminder.hour === h ? 'selected' : ''}>${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'pm' : 'am'}</option>`).join('')}</select></label>
    ${open.length ? open.map(card).join('') : '<p class="muted">No open loans. Tap <b>+ Add</b>.</p>'}
    ${done.length ? `<details style="margin-top:.5rem"><summary class="small">Settled (${done.length})</summary>${done.map(card).join('')}</details>` : ''}</div>`;
  const setRem = () => api('/api/owner/loans/settings', { method: 'PUT', body: { on: box.querySelector('#lnRem').checked, hour: Number(box.querySelector('#lnHour').value) } }).then(() => toast('Reminder saved')).catch((e) => toast(e.message, true));
  box.querySelector('#lnRem').onchange = setRem; box.querySelector('#lnHour').onchange = setRem;
  box.querySelector('#lnAdd').onclick = () => loanModal(null, box);
  box.querySelectorAll('[data-ln]').forEach((el) => el.onclick = (e) => { if (e.target.closest('[data-noopen]')) return; loanModal(r.loans.find((x) => x.id === el.dataset.ln), box); });
  box.querySelectorAll('[data-asked]').forEach((b) => b.onclick = () => {
    const note = prompt('What did they say? (optional)', '') ?? null; if (note === null) return;
    withBtn(b, async () => { await api(`/api/owner/loans/${b.dataset.asked}/asked`, { method: 'POST', body: { note } }); toast('Noted – no reminder for them today'); loansView(box); });
  });
  box.querySelectorAll('[data-gotback]').forEach((b) => b.onclick = () => {
    const l = r.loans.find((x) => x.id === b.dataset.gotback);
    const a = prompt(`How much did ${l.name} give back? (Rs)`, ''); if (!a) return;
    const n = Number(String(a).replace(/[, ]/g, '')); if (!(n > 0)) return toast('Type an amount', true);
    withBtn(b, async () => {
      const body = { ...l, back: [...l.back, { amount: n, when: today }] };
      if (n >= l.owed && confirm(`That covers everything ${l.name} owes. Mark as settled?`)) body.settled = true;
      await api('/api/owner/loans/' + l.id, { method: 'PUT', body }); toast('Saved'); loansView(box);
    });
  });
}
function loanModal(l, box) {
  const given = l?.given?.length ? l.given.map((x) => ({ ...x })) : [{ amount: '', approx: true, when: '' }];
  const back = l?.back?.map((x) => ({ ...x })) || [];
  openModal(`<div class="row between"><h2 style="margin:0">${l ? 'Edit loan' : 'New loan'}</h2><button class="ghost sm" id="lnX">Close</button></div>
    <form id="lnF">
      <label>Person</label><input name="name" maxlength="80" required value="${esc(l?.name || '')}" placeholder="Name">
      <label style="margin-top:.4rem">Phone (for WhatsApp, optional)</label><input name="phone" type="tel" value="${esc(l?.phone || '')}" placeholder="0300 1234567">
      <label style="margin-top:.6rem">Money you gave</label><div id="lnGiven"></div>
      <button type="button" class="ghost sm" id="lnGAdd" style="padding-left:0">+ Another amount</button>
      ${back.length ? `<label style="margin-top:.5rem">Got back</label><div class="small">${back.map((x) => `${money(x.amount)}${x.when ? ` (${esc(fmtDate(x.when, { day: 'numeric', month: 'short', year: 'numeric' }))})` : ''}`).join(' · ')}</div>` : ''}
      <label style="margin-top:.5rem">Note</label><input name="note" maxlength="500" value="${esc(l?.note || '')}">
      <label class="inline-check" style="margin-top:.5rem"><input type="checkbox" name="remind" ${l?.remind === false ? '' : 'checked'}> Remind me every day to ask</label>
      ${l ? `<label class="inline-check"><input type="checkbox" name="settled" ${l.settled ? 'checked' : ''}> ✅ Settled (all paid back)</label>` : ''}
      <div class="dl-sum" id="lnSum"></div>
      <div class="grid" style="margin-top:.6rem"><button>Save</button>${l ? '<button type="button" class="ghost" id="lnDel" style="color:var(--bad)">Delete</button>' : ''}</div>
    </form>`, (m) => {
    const F = m.querySelector('#lnF'); const n0 = (v) => Number(String(v || '').replace(/[, ]/g, '')) || 0;
    const paint = () => {
      m.querySelector('#lnGiven').innerHTML = given.map((g, i) => `<div class="ln-g"><input placeholder="Rs" inputmode="decimal" value="${g.amount ?? ''}" data-gi="${i}" data-gk="amount">
        <input type="month" value="${esc((g.when || '').slice(0, 7))}" data-gi="${i}" data-gk="when" title="Month & year (guess is fine)">
        <label class="inline-check small"><input type="checkbox" data-gi="${i}" data-gk="approx" ${g.approx ? 'checked' : ''}>about</label><button type="button" class="ghost sm" data-grm="${i}">✕</button></div>`).join('');
      sum();
    };
    const sum = () => { const t = given.reduce((a, g) => a + n0(g.amount), 0), b = back.reduce((a, x) => a + x.amount, 0); m.querySelector('#lnSum').innerHTML = `<div class="row between"><span>Still owed</span><b>${given.some((g) => g.approx) ? '~' : ''}${money(Math.max(0, t - b))}</b></div><div class="small muted">Tick <b>about</b> when you're not sure of the exact amount.</div>`; };
    const G = m.querySelector('#lnGiven');
    G.addEventListener('input', (e) => { const el = e.target; if (el.dataset.gi == null) return; given[el.dataset.gi][el.dataset.gk] = el.type === 'checkbox' ? el.checked : el.value; sum(); });
    G.addEventListener('change', (e) => { const el = e.target; if (el.type === 'checkbox') { given[el.dataset.gi].approx = el.checked; sum(); } });
    G.addEventListener('click', (e) => { const b = e.target.closest('[data-grm]'); if (b) { given.splice(Number(b.dataset.grm), 1); if (!given.length) given.push({ amount: '', approx: true, when: '' }); paint(); } });
    m.querySelector('#lnGAdd').onclick = () => { given.push({ amount: '', approx: true, when: '' }); paint(); };
    m.querySelector('#lnX').onclick = closeModal;
    F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button:not([type])'), async () => {
      const x = formData(F);
      const body = { name: x.name, phone: x.phone, note: x.note, remind: !!F.querySelector('[name=remind]').checked, settled: !!F.querySelector('[name=settled]')?.checked,
        given: given.map((g) => ({ amount: n0(g.amount), approx: !!g.approx, when: g.when || null })), back };
      await api('/api/owner/loans' + (l ? '/' + l.id : ''), { method: l ? 'PUT' : 'POST', body }); closeModal(); toast('Saved'); loansView(box);
    }); };
    m.querySelector('#lnDel')?.addEventListener('click', (e) => { if (!confirm('Delete this loan?')) return; withBtn(e.target, async () => { await api('/api/owner/loans/' + l.id, { method: 'DELETE' }); closeModal(); loansView(box); }); });
    paint();
  }, 'loan');
}
/* ---------- owner's side deals: work with outside people, or money invested ---------- */
async function sideDeals(box) {
  const r = await api('/api/owner/deals');
  const f = S.dealFilter || 'all';
  const list = r.deals.filter((d) => f === 'all' || (f === 'open' ? d.status === 'open' : f === 'invest' ? d.type === 'investment' : d.type === 'deal'));
  const pm = (n) => `${n < 0 ? '−' : ''}${money(Math.abs(n))}`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🤝 Side deals</h2><button class="sm" id="dlAdd">+ Add</button></div>
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Your own side work and investments – kept separate from the company figures.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ${r.totals.profit >= 0 ? 'ok' : 'bad'}"><div class="v money">${pm(r.totals.profit)}</div><div class="l">✅ Profit made (finished)</div></div>
      <div class="stat"><div class="v money">${money(r.totals.received)}</div><div class="l">Money in</div></div>
      <div class="stat"><div class="v money">${money(r.totals.paid)}</div><div class="l">Paid out</div></div></div>
    ${(r.due || []).length ? `<div class="notice ${r.due.some((x) => x.left <= 0) ? 'bad' : 'warn'} small" style="margin-bottom:.6rem">📅 <b>Ending soon:</b><br>${r.due.map((x) => `${esc(x.title)} – ${x.left < 0 ? `<b>${-x.left} day${x.left === -1 ? '' : 's'} past the end date</b>` : x.left === 0 ? '<b>ends today</b>' : `${x.left} day${x.left === 1 ? '' : 's'} left`} (${esc(fmtDate(x.end, { day: 'numeric', month: 'short', year: 'numeric' }))})`).join('<br>')}</div>` : ''}
    ${r.totals.openCount ? `<div class="notice small" style="margin-bottom:.6rem">⏳ <b>Ongoing (${r.totals.openCount}) – not received yet:</b><br>Money out now <b>${money(r.totals.tiedUp)}</b> · expected back <b>${money(r.totals.expectedBack)}</b> · expected profit <b>${pm(r.totals.expectedProfit)}</b><br><span class="muted">When the money comes in, open the deal and set it to ✅ Finished – then it counts as profit made.</span></div>` : ''}
    <div class="chips" style="margin-bottom:.5rem">${[['all', 'All'], ['deal', '🧾 Deals'], ['invest', '📈 Investments'], ['open', '⏳ Ongoing']].map(([k, l]) => `<button type="button" class="chip-btn ${f === k ? 'on' : ''}" data-dlf="${k}">${l}</button>`).join('')}</div>
    ${list.length ? list.map((d) => `<div class="pv-card dl-card" data-dl="${esc(d.id)}">
      <div class="row between"><b>${d.type === 'investment' ? '📈' : '🧾'} ${esc(d.title)}</b><span class="v-profit ${d.status === 'open' ? 'muted' : d.profit >= 0 ? 'ok-t' : 'bad-t'}">${d.profit >= 0 ? '+' : ''}${pm(d.profit)}${d.status === 'open' ? ' <span class="small">expected</span>' : ''}</span></div>
      <div class="small muted">${d.start ? esc(fmtDate(d.start, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}${d.end ? ' → ' + esc(fmtDate(d.end, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}${d.daysUsed ? ` · ${d.daysUsed} day${d.daysUsed > 1 ? 's' : ''}` : ''}${d.status === 'open' ? ' · ⏳ ongoing' : ''}</div>
      <div class="pv-nums">${d.type === 'investment'
        ? `<span>Invested <b>${money(d.invested)}</b></span><span>${d.status === 'open' ? 'Will get back' : 'Got back'} <b>${money(d.returned)}</b></span>${d.roi != null ? `<span>Return <b>${d.roi}%</b></span>` : ''}${d.yearly != null ? `<span class="muted">≈ ${d.yearly}% a year</span>` : ''}`
        : `<span>Got <b>${money(d.received)}</b></span><span>Paid <b>${money(d.outAmount)}</b>${d.unpaid ? ` <span class="warn-t">(${money(d.unpaid)} still to pay)</span>` : ''}</span>${d.margin != null ? `<span>Kept <b>${d.margin}%</b></span>` : ''}`}
        ${d.perDay != null ? `<span>${pm(d.perDay)}/day</span>` : ''}</div>
      ${d.type === 'deal' && d.payments.length ? `<div class="small">${d.payments.map((x) => `${esc(x.to || '—')} ${money(x.amount)}${x.paid ? '' : ' ⏳'}`).join(' · ')}</div>` : ''}
      ${d.note ? `<div class="small muted">${esc(d.note)}</div>` : ''}
    </div>`).join('') : '<p class="muted">Nothing here yet. Tap <b>+ Add</b>.</p>'}</div>`;
  box.querySelector('#dlAdd').onclick = () => dealModal(null, box);
  box.querySelectorAll('[data-dlf]').forEach((b) => b.onclick = () => { S.dealFilter = b.dataset.dlf; sideDeals(box); });
  box.querySelectorAll('[data-dl]').forEach((el) => el.onclick = () => dealModal(r.deals.find((d) => d.id === el.dataset.dl), box));
}
function dealModal(d, box) {
  let type = d?.type || 'deal';
  const pays = d?.payments?.length ? d.payments.map((x) => ({ ...x })) : [{ to: '', amount: '', paid: true }];
  openModal(`<div class="row between"><h2 style="margin:0">${d ? 'Edit' : 'New'} side deal</h2><button class="ghost sm" id="dlX">Close</button></div>
    <div class="chips" style="margin:.5rem 0"><button type="button" class="chip-btn" data-dtype="deal">🧾 Deal / job</button><button type="button" class="chip-btn" data-dtype="investment">📈 Investment</button></div>
    <form id="dlF">
      <label>Name</label><input name="title" maxlength="100" required placeholder="e.g. Website job for Ali, Plot investment" value="${esc(d?.title || '')}">
      <div class="fields" style="margin-top:.4rem"><div><label>Start</label><input type="date" name="start" value="${esc(d?.start || '')}"></div><div><label>End</label><input type="date" name="end" value="${esc(d?.end || '')}"></div></div>
      <label style="margin-top:.4rem">Or number of days <span class="small muted">(if no dates)</span></label><input name="days" type="number" min="0" inputmode="numeric" value="${d?.days ?? ''}">
      <div class="dl-deal">
        <label style="margin-top:.5rem">Total amount you got (Rs)</label><input name="received" inputmode="decimal" value="${d?.received || ''}" placeholder="0">
        <label style="margin-top:.5rem">Who you paid from it</label><div id="dlPays"></div>
        <button type="button" class="ghost sm" id="dlPayAdd" style="padding-left:0">+ Add person</button>
      </div>
      <div class="dl-inv">
        <div class="fields" style="margin-top:.5rem"><div><label>Invested (Rs)</label><input name="invested" inputmode="decimal" value="${d?.invested || ''}" placeholder="0"></div><div><label>Got back (Rs)</label><input name="returned" inputmode="decimal" value="${d?.returned || ''}" placeholder="0"></div></div>
      </div>
      <label style="margin-top:.5rem">Status</label><select name="status"><option value="done" ${d?.status !== 'open' ? 'selected' : ''}>✅ Finished</option><option value="open" ${d?.status === 'open' ? 'selected' : ''}>⏳ Ongoing</option></select>
      <label style="margin-top:.5rem">Note</label><input name="note" maxlength="500" value="${esc(d?.note || '')}">
      <div class="dl-sum" id="dlSum"></div>
      <div class="grid" style="margin-top:.6rem"><button>Save</button>${d ? '<button type="button" class="ghost" id="dlDel" style="color:var(--bad)">Delete</button>' : ''}</div>
    </form>`, (m) => {
    const F = m.querySelector('#dlF');
    const num0 = (v) => Number(String(v || '').replace(/[, ]/g, '')) || 0;
    const paint = () => {
      m.querySelectorAll('[data-dtype]').forEach((b) => b.classList.toggle('on', b.dataset.dtype === type));
      m.querySelector('.dl-deal').hidden = type !== 'deal'; m.querySelector('.dl-inv').hidden = type !== 'investment';
      m.querySelector('#dlPays').innerHTML = pays.map((x, i) => `<div class="dl-pay"><input placeholder="Name" value="${esc(x.to || '')}" data-pi="${i}" data-pk="to"><input placeholder="Rs" inputmode="decimal" value="${x.amount ?? ''}" data-pi="${i}" data-pk="amount"><label class="inline-check small"><input type="checkbox" data-pi="${i}" data-pk="paid" ${x.paid !== false ? 'checked' : ''}>paid</label><button type="button" class="ghost sm" data-prm="${i}">✕</button></div>`).join('');
      sum();
    };
    const sum = () => {
      const x = formData(F);
      let days = x.days ? Number(x.days) : null;
      if (!days && x.start && x.end) days = Math.max(1, Math.round((Date.parse(x.end) - Date.parse(x.start)) / 86400000) + 1);
      const inA = type === 'investment' ? num0(x.returned) : num0(x.received);
      const outA = type === 'investment' ? num0(x.invested) : pays.reduce((a, p0) => a + num0(p0.amount), 0);
      const pr = inA - outA;
      m.querySelector('#dlSum').innerHTML = `<div class="row between"><span>${type === 'investment' ? 'Got back − invested' : 'Got − paid out'}</span><b class="${pr >= 0 ? 'ok-t' : 'bad-t'}">${pr < 0 ? '−' : ''}${money(Math.abs(pr))} profit</b></div>
        <div class="small muted">${outA ? `${Math.round((pr / outA) * 1000) / 10}% return` : ''}${days ? ` · ${days} day${days > 1 ? 's' : ''} · ${money(Math.round(pr / days))}/day` : ''}${type === 'investment' && outA && days ? ` · ≈ ${Math.round((pr / outA) * 36500 / days) / 10}% a year` : ''}</div>`;
    };
    m.querySelector('#dlX').onclick = closeModal;
    m.querySelectorAll('[data-dtype]').forEach((b) => b.onclick = () => { type = b.dataset.dtype; paint(); });
    m.querySelector('#dlPayAdd').onclick = () => { pays.push({ to: '', amount: '', paid: true }); paint(); };
    m.querySelector('#dlPays').addEventListener('input', (e) => { const el = e.target; if (el.dataset.pi == null) return; pays[el.dataset.pi][el.dataset.pk] = el.type === 'checkbox' ? el.checked : el.value; sum(); });
    m.querySelector('#dlPays').addEventListener('change', (e) => { const el = e.target; if (el.type === 'checkbox') { pays[el.dataset.pi].paid = el.checked; sum(); } });
    m.querySelector('#dlPays').addEventListener('click', (e) => { const b = e.target.closest('[data-prm]'); if (b) { pays.splice(Number(b.dataset.prm), 1); if (!pays.length) pays.push({ to: '', amount: '', paid: true }); paint(); } });
    F.addEventListener('input', sum);
    F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button:not([type])'), async () => {
      const x = formData(F);
      const body = { ...x, type, payments: pays.map((p0) => ({ to: p0.to, amount: num0(p0.amount), paid: p0.paid !== false })) };
      await api('/api/owner/deals' + (d ? '/' + d.id : ''), { method: d ? 'PUT' : 'POST', body });
      closeModal(); toast('Saved'); sideDeals(box);
    }); };
    m.querySelector('#dlDel')?.addEventListener('click', (e) => { if (!confirm('Delete this side deal?')) return; withBtn(e.target, async () => { await api('/api/owner/deals/' + d.id, { method: 'DELETE' }); closeModal(); toast('Deleted'); sideDeals(box); }); });
    paint();
  }, 'deal');
}
/** "How full is their day": load %, status and what they could still take. */
function capLine(c) {
  if (!c) return '<div class="small muted">Capacity: no finished working days yet this month</div>';
  const icon = c.status === 'room' ? '🟢' : c.status === 'full' ? '✅' : '🔥';
  const what = c.status === 'room' ? `has room – can take about ${c.spareMarkupsPerDay ? `${num(c.spareMarkupsPerDay)} more markups/day` : `${num(c.spareHoursPerDay)} more h/day`}`
    : c.status === 'full' ? 'working at full capacity' : c.targetPerDay ? 'above target – doing extra 👏' : 'over their shift hours – watch for overtime';
  const done = [c.hoursPerDay ? `${num(c.hoursPerDay)} of ${num(c.shiftHoursPerDay)} h/day` : '', c.targetPerDay ? `${num(c.markupsPerDay)} of ${num(c.targetPerDay)} markups/day` : ''].filter(Boolean).join(' · ');
  return `<div class="cap-line cap-${c.status}"><div class="row between"><span>${icon} <b>${c.load}%</b> busy</span><span class="small">${esc(what)}</span></div>
    <div class="capbar"><i style="width:${Math.min(100, c.load)}%"></i></div><div class="small muted">${done || 'no work logged yet'} · last ${c.days} working day${c.days === 1 ? '' : 's'}</div></div>`;
}
function teamCapHTML(rows) {
  const w = rows.filter((x) => x.capacity);
  if (!w.length) return '';
  const g = (s2) => w.filter((x) => x.capacity.status === s2);
  const names = (l) => l.map((x) => esc(x.name.split(' ')[0])).join(', ');
  return `<div class="goal-card" style="margin-bottom:.6rem"><b>👥 Team capacity</b>
    ${g('room').length ? `<div class="small" style="margin-top:.3rem">🟢 <b>Can take more:</b> ${names(g('room'))} – give them more work (markups or hours).</div>` : ''}
    ${g('full').length ? `<div class="small">✅ <b>Full:</b> ${names(g('full'))}</div>` : ''}
    ${g('over').length ? `<div class="small">🔥 <b>Above capacity:</b> ${names(g('over'))} – doing extra; if it's overtime every day, move some work to someone with room.</div>` : ''}
    <div class="small muted" style="margin-top:.3rem">Busy % = hours logged ÷ shift hours, and markups done ÷ their daily target (finished days, leave and off days not counted).</div></div>`;
}
/* ---------- secret value board (owner only): value each person brings = work x project rate - salary ---------- */
/** Who to push: everyone below the ROI target, with the extra work their project needs this month. */
function pushHTML(r) {
  const P = r.push; if (!P || !P.rows.length) return '';
  const pct = Math.round(P.target * 100), low = P.rows.filter((x) => !x.ok), ok = P.rows.filter((x) => x.ok);
  const amt = (x) => (x.perHour ? `${num(x.extra)} h` : `${num(Math.ceil(x.extra))} ${esc(x.unit)}`);
  return `<div class="card" style="margin:.4rem 0 .8rem;box-shadow:none;border:1px solid var(--line)">
    <div class="row between"><b>🎯 Who to push for ${pct}% ROI</b><button type="button" class="ghost sm" data-roitarget>Change target</button></div>
    <div class="small muted">Month-end at today's pace vs ${pct}% (work value = ${(P.target + 1).toFixed(1).replace('.0', '')} × salary).</div>
    ${low.length ? `<table class="pv-tab"><thead><tr><th>Person</th><th>Project</th><th>Extra needed</th><th>Per day</th></tr></thead><tbody>${low.map((x) => `<tr><td><b>${esc(x.name)}</b><br><span class="small bad-t">heading to ${x.roi >= 0 ? '+' : '−'}${Math.abs(Math.round(x.roi * 100))}%</span></td><td>${esc(x.project)}${x.client ? '<br><span class="small muted">client work</span>' : ''}</td><td><b>${amt(x)}</b><br><span class="small muted">Rs ${num(Math.round(x.gap))}</span></td><td>${x.perDay ? `${num(x.perDay)}${x.perHour ? ' h' : ''}` : '—'}${x.daysLeft ? `<br><span class="small muted">${x.daysLeft} days left</span>` : ''}</td></tr>`).join('')}</tbody></table>` : `<div class="ok-t small" style="margin-top:.3rem">Everyone is on track for ${pct}% ✓</div>`}
    ${ok.length && low.length ? `<div class="small ok-t" style="margin-top:.3rem">On track: ${ok.map((x) => esc(x.name)).join(', ')}</div>` : ''}</div>`;
}
async function valueBoard(box) {
  S.vbTab = S.vbTab || 'projects';
  box.innerHTML = loaderHTML();
  if (S.vbTab === 'projects') return projectValueBoard(box);
  const r = await api('/api/owner/member-value?month=' + S.month);
  const max = Math.max(1, ...r.rows.map((x) => Math.abs(x.value)));
  // ROI: work value vs the full monthly salary (without deductions)
  const roi = (v, sal) => (sal > 0 ? (v - sal) / sal : null);
  const roiTxt = (v, sal) => { const k = roi(v, sal); return k == null ? '—' : `${k >= 0 ? '+' : '−'}${Math.abs(Math.round(k * 100)).toLocaleString()}%`; };
  const perRs = (v, sal) => (sal > 0 ? `Rs ${(v / sal).toFixed(1)} per Rs 1` : '');
  r.rows.sort((a, b) => (roi(b.value, b.fullSalary) ?? -1e9) - (roi(a.value, a.fullSalary) ?? -1e9));
  const totSal = r.rows.reduce((a, x) => a + (x.fullSalary || 0), 0);
  const net = r.totalValue - totSal;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💎 Value board</h2>${monthPicker('vb')}</div>${vbTabs()}
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Value = each person's work × the project's rate (markups × Rs per markup, hours × Rs per hour). <b>ROI</b> = (value − salary) ÷ salary, using the full monthly salary without deductions. Ranked by ROI.${r.daysSoFar < r.daysInMonth ? ` Month not over (${r.daysSoFar} of ${r.daysInMonth} days) – value still growing.` : ''}</div>
    ${daySliderHTML(r)}
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ok"><div class="v money" data-sl="tv">${money(r.totalValue)}</div><div class="l">Work value</div></div>
      <div class="stat"><div class="v money" data-sl="ts">${money(totSal)}</div><div class="l">Salaries (month)</div></div>
      <div class="stat ${net >= 0 ? 'ok' : 'bad'}" data-slbox="tn"><div class="v" data-sl="troi">${roiTxt(r.totalValue, totSal)}</div><div class="l">Team ROI · ${perRs(r.totalValue, totSal)}</div></div></div>
    ${r.noRate.length ? `<div class="notice warn small">No rate set for: <b>${esc(r.noRate.join(', '))}</b> — their work counts as Rs 0. Set rates in Owner → 🧮 Income &amp; calculator.</div>` : ''}
    ${pushHTML(r)}
    ${teamCapHTML(r.rows)}
    <ul class="vboard">${r.rows.map((x, i) => `<li>
      <div class="row between"><span class="row" style="gap:.55rem;flex-wrap:nowrap;min-width:0">${['🥇', '🥈', '🥉'][i] || `<span class="vrank">${i + 1}</span>`}${userDp(x, 36)}<b>${esc(x.name)}</b></span>
        <span class="v-profit ${x.value >= x.fullSalary ? 'ok-t' : 'bad-t'}" style="text-align:right"><span data-slr="${esc(x.username)}">${roiTxt(x.value, x.fullSalary)}</span><br><span class="small muted" data-slk="${esc(x.username)}">${perRs(x.value, x.fullSalary)}</span></span></div>
      <div class="vbar"><i style="width:${Math.max(0, (x.value / max) * 100)}%"></i></div>
      <div class="small">${x.projects.length ? x.projects.map((p) => `${esc(p.name)}${p.note ? ` (${esc(p.note)})` : ''}: ${p.perHour ? fmtHM(p.qty) + ' h' : num(p.qty) + ' ' + esc(p.unit)} × ${money(p.rate)} = <b>${money(p.value)}</b>`).join('<br>') : '<span class="muted">No work this month</span>'}</div>
      <div class="small muted">Value <b data-slv="${esc(x.username)}">${money(x.value)}</b> − salary ${money(x.fullSalary)} = <b data-slp="${esc(x.username)}">${x.value - x.fullSalary < 0 ? '−' : '+'}${money(Math.abs(x.value - x.fullSalary))}</b></div>
      ${(() => { const q = r.push?.rows.find((y) => y.username === x.username); if (!q) return ''; return q.ok ? `<div class="small ok-t">🎯 On track for ${Math.round(r.push.target * 100)}% ROI (month end ~${roiTxt(q.projected, q.salary)})</div>` : `<div class="small bad-t">🎯 For ${Math.round(r.push.target * 100)}% ROI: needs <b>${q.perHour ? num(q.extra) + ' h' : num(Math.ceil(q.extra)) + ' ' + esc(q.unit)}</b> more on ${esc(q.project)}${q.perDay ? ` (~${num(q.perDay)}${q.perHour ? ' h' : ''}/day extra)` : ''} · now heading to ${roiTxt(q.projected, q.salary)}</div>`; })()}
      ${capLine(x.capacity)}</li>`).join('')}</ul>
    ${r.fixed.length ? `<div class="small muted" style="margin-top:.5rem">Not in this board (fixed monthly income, not per person): ${r.fixed.map((f) => `${esc(f.name)} ${money(f.amount)}`).join(' · ')}</div>` : ''}</div>`;
  bindMonthPicker(box, () => valueBoard(box)); bindVbTabs(box);
  const rt = box.querySelector('[data-roitarget]');
  if (rt) rt.onclick = () => { const v = prompt('ROI target for everyone (%)', Math.round(r.push.target * 100)); if (v === null) return; withBtn(rt, async () => { await api('/api/owner/roi-target', { method: 'PUT', body: { percent: Number(v) } }); valueBoard(box); }); };
  bindDaySlider(box, r, (d) => {
    const k = scaleK(r, d); let tv = 0, ts = 0;
    // a project can't go past the work available (e.g. Rosor 140 h): everyone on it is scaled down together
    const units = {}; for (const x of r.rows) for (const w of x.projects) units[w.id] = (units[w.id] || 0) + w.qty;
    const fac = (id) => (r.caps?.[id] && units[id] ? Math.min(k.work, r.caps[id] / units[id]) : k.work);
    for (const x of r.rows) {
      const v = x.projects.reduce((a2, w) => a2 + w.value * fac(w.id), 0), sl = x.fullSalary; tv += v; ts += sl;
      const u = CSS.escape(x.username);
      setTxt(box, `[data-slv="${u}"]`, money(v)); setTxt(box, `[data-slr="${u}"]`, roiTxt(v, sl)); setTxt(box, `[data-slk="${u}"]`, perRs(v, sl));
      setTxt(box, `[data-slp="${u}"]`, `${v - sl < 0 ? '−' : '+'}${money(Math.abs(v - sl))}`);
    }
    setTxt(box, '[data-sl="tv"]', money(tv)); setTxt(box, '[data-sl="ts"]', money(ts)); setTxt(box, '[data-sl="troi"]', roiTxt(tv, ts));
  });
}
/* ---------- day slider: move to any day of the month to see where things will be at the current pace ---------- */
function daySliderHTML(r) {
  const dim = r.daysInMonth, today = r.daysSoFar || 0;
  if (!today || today > dim) return '';
  const d0 = Math.min(dim, Math.max(1, S.vbDay && S.vbDayMonth === r.month ? S.vbDay : today));
  return `<div class="day-slider"><div class="row between"><b data-sldate></b><button type="button" class="ghost sm" data-sltoday ${d0 === today ? 'hidden' : ''}>Back to today</button></div>
    <input type="range" min="1" max="${dim}" value="${d0}" data-slider aria-label="Day of the month">
    <div class="ds-ticks"><span>1</span><span class="ds-today" style="left:${((today - 1) / (dim - 1)) * 100}%">▲ today</span><span>${dim}</span></div>
    <div class="small muted" data-slnote></div></div>`;
}
/** How much to scale: work grows with the days worked at today's pace; salary with the days of the month. */
function scaleK(r, d) {
  const cur = r.daysSoFar || 1;
  return { work: d / cur, sal: d / r.daysInMonth };
}
const setTxt = (box, sel, t) => { const el = box.querySelector(sel); if (el) el.textContent = t; };
function setProfit(el, v, signed, boxEl) {
  if (!el) return;
  el.textContent = `${v < 0 ? '−' : signed ? '+' : ''}${money(Math.abs(v))}`;
  if (signed) el.className = `v-profit ${v >= 0 ? 'ok-t' : 'bad-t'}`;
  if (boxEl) boxEl.className = `stat ${v >= 0 ? 'ok' : 'bad'}`;
}
function bindDaySlider(box, r, apply) {
  const sl = box.querySelector('[data-slider]'); if (!sl) return;
  const today = r.daysSoFar, dim = r.daysInMonth;
  const paint = () => {
    const d = Number(sl.value); S.vbDay = d; S.vbDayMonth = r.month;
    const date = new Date(`${r.month}-${String(d).padStart(2, '0')}T12:00:00Z`);
    box.querySelector('[data-sldate]').textContent = `📅 ${date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} – day ${d} of ${dim}`;
    box.querySelector('[data-slnote]').innerHTML = d === today ? 'Today – real numbers so far.' : d > today ? `<b>Prediction</b> for ${d - today} day${d - today === 1 ? '' : 's'} ahead at the current pace (work available limits included).` : '<b>Estimate</b> for an earlier day at the average pace.';
    box.querySelector('[data-sltoday]').hidden = d === today;
    sl.style.setProperty('--fill', `${((d - 1) / (dim - 1)) * 100}%`);
    box.classList.toggle('predicting', d !== today);
    if (d === today) { apply(today); return; }
    apply(d);
  };
  sl.addEventListener('input', paint);
  box.querySelector('[data-sltoday]').onclick = () => { sl.value = today; paint(); };
  paint();
}
const vbTabs = () => `<div class="chips" style="margin:.5rem 0"><button type="button" class="chip-btn ${S.vbTab === 'projects' ? 'on' : ''}" data-vbtab="projects">📁 Projects</button><button type="button" class="chip-btn ${S.vbTab === 'people' ? 'on' : ''}" data-vbtab="people">👤 People</button></div>`;
const bindVbTabs = (box) => box.querySelectorAll('[data-vbtab]').forEach((b) => b.onclick = () => { S.vbTab = b.dataset.vbtab; valueBoard(box); });
/** Each project: what it earns vs the salaries of the staff on it (salary shared by the value each person made there). */
async function projectValueBoard(box) {
  const r = await api('/api/owner/project-value?month=' + S.month);
  const net = r.totalIncome - r.totalSalaryFull;
  const qtyTxt = (w) => w.map((x) => `${x.perHour ? fmtHM(x.qty) + ' h' : num(x.qty) + ' ' + esc(x.unit)}${x.note ? ` (${esc(x.note)})` : ''}`).join(' + ');
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💎 Value board</h2>${monthPicker('vb')}</div>${vbTabs()}
    <div class="small muted" style="margin-bottom:.6rem">🔒 Only you see this. <b>Income</b> = what the client pays for the project (work × rate, + fixed amount once received). <b>Staff cost</b> = the full monthly salary of the people on it, without late / absence deductions (someone on one project: their whole salary; on several: split by the work they did, or equally). Profit can show minus early in the month until the work comes in. Admin markups count as Raheel's.</div>
    ${daySliderHTML(r)}
    ${goalCardHTML(r)}
    <div id="mkBonus"></div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ok"><div class="v money" data-sl="ti">${money(r.totalIncome)}</div><div class="l">Project income</div></div>
      <div class="stat"><div class="v money" data-sl="ts">${money(r.totalSalaryFull)}</div><div class="l">Staff cost (full month)</div></div>
      <div class="stat ${net >= 0 ? 'ok' : 'bad'}" data-slbox="tn"><div class="v money" data-sl="tn">${net < 0 ? '−' : ''}${money(Math.abs(net))}</div><div class="l">Profit from projects</div></div></div>
    ${r.projects.map((p) => `<div class="pv-card">
      <div class="row between"><b style="font-size:1.05rem">${esc(p.name)} <span class="pill off">${p.billing === 'hour' ? 'per hour' : 'per markup'}</span></b><span class="v-profit ${p.profitFull >= 0 ? 'ok-t' : 'bad-t'}" data-slp="${esc(p.id)}">${p.profitFull < 0 ? '−' : '+'}${money(Math.abs(p.profitFull))}</span></div>
      <div class="pv-nums"><span>Income <b data-sli="${esc(p.id)}">${money(p.income)}</b></span><span>Staff cost <b data-sls="${esc(p.id)}">${money(p.salaryFull)}</b></span></div>
      ${p.fixed ? `<div class="small ${p.fixedReceived ? 'ok-t' : 'warn-t'}">Fixed ${money(p.fixed)} ${p.fixedReceived ? 'received ✓ (in income)' : 'not received yet (not in income)'}</div>` : ''}
      <div class="vbar"><i style="width:${p.income + p.salaryFull ? Math.max(0, Math.min(100, (p.income / Math.max(p.income, p.salaryFull)) * 100)) : 0}%"></i></div>
      ${p.people.length ? `<table class="pv-tab"><thead><tr><th>Person</th><th>Work</th><th>Salary share</th></tr></thead><tbody>${p.people.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.work.length ? qtyTxt(x.work) : '<span class="muted">—</span>'}</td><td>${money(x.salaryFull)}</td></tr>`).join('')}</tbody></table>` : '<div class="small muted">Nobody worked on it this month.</div>'}
    </div>`).join('') || '<p class="muted">No project income or work this month.</p>'}</div>`;
  bindMonthPicker(box, () => valueBoard(box)); bindVbTabs(box);
  markupsBonusCard(box.querySelector('#mkBonus'));
  bindDaySlider(box, r, (d) => {
    const k = scaleK(r, d); let ti = 0, ts = 0;
    for (const p of r.projects) {
      const fixedIn = p.fixedReceived ? p.fixed || 0 : 0;
      let work = (p.income - fixedIn) * k.work;
      const gp = r.goal?.projects?.find((y) => y.id === p.id);
      if (gp?.cap != null && gp.rate) work = Math.min(work, gp.cap * gp.rate); // can't go past the work available (e.g. Rosor 140 h)
      const inc = work + fixedIn, sal = p.salaryFull;
      ti += inc; ts += sal;
      setTxt(box, `[data-sli="${CSS.escape(p.id)}"]`, money(inc)); setTxt(box, `[data-sls="${CSS.escape(p.id)}"]`, money(sal));
      setProfit(box.querySelector(`[data-slp="${CSS.escape(p.id)}"]`), inc - sal, true);
    }
    setTxt(box, '[data-sl="ti"]', money(ti)); setTxt(box, '[data-sl="ts"]', money(ts)); setProfit(box.querySelector('[data-sl="tn"]'), ti - ts, false, box.querySelector('[data-slbox="tn"]'));
  });
  box.querySelectorAll('[data-setmax]').forEach((b) => b.onclick = () => {
    const v = prompt(`${b.dataset.name}: realistic most per day (${b.dataset.u})?\nLeave empty for no limit.`, b.dataset.cur);
    if (v === null) return;
    withBtn(b, async () => { await api('/api/owner/profit-goal/daily', { method: 'PUT', body: { projectId: b.dataset.setmax, max: v.trim() } }); valueBoard(box); });
  });
  box.querySelector('[data-goaledit]')?.addEventListener('click', () => {
    const g = r.goal;
    openModal(`<h2>🎯 Profit goal</h2><form id="pgF"><label>Every month (Rs)</label><input name="monthly" inputmode="numeric" value="${g.monthly}">
      <label style="margin-top:.5rem">Whole year (Rs)</label><input name="yearly" inputmode="numeric" value="${g.yearly}"><div class="small muted">1 crore a year = 8.33 lakh a month; a higher monthly goal gives a buffer.</div>
      <label style="margin-top:.5rem">Goal year starts</label><input type="month" name="startMonth" value="${esc(g.startMonth)}"><div class="small muted">12 months from here (now ${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}).</div>
      <label style="margin-top:.6rem">Work available each month</label>
      <div class="small muted" style="margin-bottom:.3rem">How much work the client gives (empty = no limit). Tick <b>can push extra</b> where the team can grab more work – the missing part of the goal goes there first.</div>
      ${r.projects.map((x) => `<div class="cap-row"><span><b>${esc(x.name)}</b></span><span class="row" style="gap:.3rem;flex-wrap:nowrap"><input data-cap="${esc(x.id)}" inputmode="numeric" placeholder="no limit" value="${g.caps?.[x.id] ?? ''}" style="width:5.5rem"><span class="small muted">${x.billing === 'hour' ? 'h' : 'markups'}</span></span>
        <label class="inline-check small"><input type="checkbox" data-flex="${esc(x.id)}" ${g.flex?.[x.id] ? 'checked' : ''}>can push extra</label>
        <span class="small muted">Realistic most per day</span><input data-daily="${esc(x.id)}" inputmode="decimal" placeholder="no limit" value="${g.daily?.[x.id] ?? ''}" style="width:5.5rem"></div>`).join('')}
      <div class="grid" style="margin-top:.6rem"><button>Save</button><button type="button" class="secondary" id="pgX">Cancel</button></div></form>`, (m) => {
      m.querySelector('#pgX').onclick = closeModal;
      const F = m.querySelector('#pgF');
      F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button'), async () => {
        const caps = {}; F.querySelectorAll('[data-cap]').forEach((i) => { if (i.value.trim()) caps[i.dataset.cap] = i.value.trim(); });
        const flex = {}; F.querySelectorAll('[data-flex]').forEach((i) => { if (i.checked) flex[i.dataset.flex] = true; });
        const daily = {}; F.querySelectorAll('[data-daily]').forEach((i) => { if (i.value.trim()) daily[i.dataset.daily] = i.value.trim(); });
        await api('/api/owner/profit-goal', { method: 'PUT', body: { ...formData(F), caps, flex, daily } }); closeModal(); valueBoard(box);
      }); };
    });
  });
}
function goalCardHTML(r) {
  const g = r.goal; if (!g) return '';
  const rs = (n) => `Rs ${Math.round(Math.abs(n)).toLocaleString('en-PK')}`;
  const pm = (n) => `${n < 0 ? '−' : ''}${rs(n)}`;
  const big = (n) => (Math.abs(n) >= 1e7 ? `${+(n / 1e7).toFixed(2)} crore` : `${+(n / 1e5).toFixed(2)} lakh`); // 10,00,000 -> 10 lakh, 1,00,00,000 -> 1 crore
  const lakh = big;
  const short = (n) => (Math.abs(n) >= 1e5 ? `${n < 0 ? '−' : ''}${+(Math.abs(n) / 1e5).toFixed(2)} L` : pm(n));
  const isCur = r.daysSoFar < r.daysInMonth && r.daysSoFar > 0;
  const pctM = g.monthly ? Math.max(0, Math.min(100, (g.profit / g.monthly) * 100)) : 0;
  const pctP = g.monthly ? Math.max(0, Math.min(100, (g.pace / g.monthly) * 100)) : 0;
  const pctY = g.yearly ? Math.max(0, Math.min(100, (g.yearSoFar / g.yearly) * 100)) : 0;
  return `<div class="goal-card">
    <div class="row between"><b>🎯 Profit goal ${esc(lakh(g.monthly))}${g.flexYear ? ' this month' : ' / month'}</b><button class="ghost sm" data-goaledit>Edit</button></div>
    <div class="row between small" style="margin-top:.3rem"><span>Made so far <b>${pm(g.profit)}</b></span><span>${Math.round(pctM)}%</span></div>
    <div class="bar goal"><i style="width:${pctM}%"></i><span class="pace" style="left:${pctP}%" title="Where the current pace ends"></span></div>
    ${isCur ? `<div class="small">At this pace: <b class="${g.onTrack ? 'ok-t' : 'bad-t'}">${pm(g.pace)}</b> by month end ${g.onTrack ? '✅ on track' : `– short by <b>${pm(g.gap)}</b>`}.<br>Needed from now: <b>${pm(g.needPerDay)}/day</b> for ${g.daysLeft} day${g.daysLeft === 1 ? '' : 's'}.</div>` : ''}
    ${g.inWindow ? `<div class="row between small" style="margin-top:.5rem"><span>Goal year <b>${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}</b>: <b>${pm(g.yearSoFar)}</b> of ${esc(lakh(g.yearly))}</span><span>${Math.round(pctY)}%</span></div>
    <div class="bar goal y"><i style="width:${pctY}%"></i><span class="pace" style="left:${g.yearly ? Math.max(0, Math.min(100, (g.projection / g.yearly) * 100)) : 0}%"></span></div>
    ${g.projection != null ? `<div class="small">Full year at this pace: <b class="${g.projection >= g.yearly ? 'ok-t' : 'bad-t'}">${esc(big(g.projection))}</b>${g.projection >= g.yearly ? ' ✅' : ` – short by ${esc(big(g.yearly - g.projection))}`} · ${g.monthsLeft} month${g.monthsLeft === 1 ? '' : 's'} left after this one</div>` : ''}`
      : `<div class="small muted" style="margin-top:.5rem">This month is outside the goal year (${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}).</div>`}
    ${targetsHTML(g.targets, short, rs, g)}
    ${g.advice?.length ? `<details class="small" style="margin-top:.6rem" open><summary><b>🧠 Adviser</b> – hire, spend, new project?</summary>
      ${g.advice.map((x) => `<div class="notice small ${x.k === 'act' ? 'bad' : x.k === 'good' ? 'ok' : ''}" style="margin-top:.35rem">${x.k === 'act' ? '🔴' : x.k === 'good' ? '🟢' : '🟡'} <b>${esc(x.t)}</b><br>${esc(x.d)}</div>`).join('')}
      <div class="muted" style="margin-top:.3rem">Worked out from this month's targets, each person's spare room, each project against its 2026 average, and work value vs salary. Updates with every entry.</div></details>` : ''}
    ${isCur && g.projects.length ? `<details class="small" style="margin-top:.5rem" open><summary><b>Plan per project</b> – updates with every work entry</summary>
      ${g.projects.filter((x) => x.rate || x.soFar).map((x) => {
        const u = x.unit === 'hours' ? 'h' : x.unit;
        const plan = !x.rate ? '<span class="muted">fixed income</span>'
          : x.atLimit ? `🔒 <b>${num(x.needUnitsPerDay)} ${esc(u)}/day</b> – ${x.dailyMax && Math.abs(x.needUnitsPerDay - x.dailyMax) < 0.15 ? 'realistic most' : 'all the work available'}`
          : x.extraPerDay > 0 ? `Do <b>${num(x.needUnitsPerDay)} ${esc(u)}/day</b> <span class="ok-t">(+${num(x.extraPerDay)} extra)</span>`
          : `Keep <b>${num(x.needUnitsPerDay)} ${esc(u)}/day</b>`;
        return `<div class="push-row">
        <div class="row between"><b>${esc(x.name)}${x.flex ? ' <span class="pill present">can push</span>' : ''}</b><span>expected <b class="${x.expected >= 0 ? 'ok-t' : 'bad-t'}">${short(x.expected)}</b></span></div>
        <div class="row between"><span class="muted">now ${num(x.nowUnitsPerDay)} ${esc(u)}/day</span><span>${plan}${x.rate ? ` <button type="button" class="ghost sm" data-setmax="${esc(x.id)}" data-u="${esc(u)}" data-name="${esc(x.name)}" data-cur="${x.dailyMax ?? ''}" title="Set what is realistic per day">✏️</button>` : ''}</span></div>
        ${x.dailyMax ? `<div class="small muted">Realistic most: ${num(x.dailyMax)} ${esc(u)}/day${x.atLimit ? ' – reached' : ''}</div>` : ''}
        ${x.extraPerDay > 0 ? `<div class="small">${x.whoCan?.length ? `👉 Who has room: ${x.whoCan.map((y) => `${esc(y.name.split(' ')[0])} +${num(y.spare)}`).join(', ')}` : '<span class="warn-t">Nobody on it has spare time – the extra needs more people or overtime.</span>'}</div>` : ''}
        ${x.cap != null ? `<div class="small muted">Work available ${num(x.cap)} ${esc(u)}/month · ${x.perHour ? fmtHM(x.hoursSoFar || 0) : num(x.unitsSoFar)} done · ${num(x.capLeft)} left</div>` : ''}</div>`; }).join('')}
      ${g.shortfall > 0 ? `<div class="small bad-t" style="margin-top:.3rem">⚠️ With these realistic numbers about <b>${rs(g.shortfall)}</b> (${rs(g.shortfall / Math.max(1, g.daysLeft))}/day) is still missing this month – more work from clients is needed, or tick “can push extra” on another project.</div>` : ''}
      <div class="muted" style="margin-top:.3rem">Each project is planned at its real pace (within the work available); the missing part of the goal goes first to “can push extra” projects. Profit = project income − staff salaries.</div></details>` : ''}
  </div>`;
}
/* ---------- messages from outside (job tracker userscript) – owner settings ---------- */
async function hookCard(box, act) {
  let h;
  try { h = await api('/api/owner/hook', act ? { method: 'POST', body: { action: act } } : {}); } catch (e) { box.innerHTML = `<div class="card"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  const script = `// ==UserScript==
// @name         Atlas Geo – send job update
// @match        https://kensgs.azurewebsites.net/*
// @grant        GM_xmlhttpRequest
// @connect      ${new URL(h.url).host}
// ==/UserScript==
function sendToAtlas(user, job, date, text) {
  GM_xmlhttpRequest({
    method: 'POST',
    url: '${h.url}',
    headers: { 'Content-Type': 'application/json', 'X-Atlas-Key': '${h.key}' },
    data: JSON.stringify({ user, job, date, text }),
    onload: (r) => console.log('Atlas:', r.status, r.responseText),
  });
}
// example: sendToAtlas('Raheel', 'Spring Run Apartments', '18-Nov-2026');`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🔗 Messages from outside</h2>
      <span class="pill ${h.enabled ? 'present' : 'absent'}">${h.enabled ? 'On' : 'Off'}</span></div>
    <p class="small muted">Lets your job tracker (Tampermonkey on <b>kensgs.azurewebsites.net</b>) post updates. The key can only post messages – it cannot read or change anything else.</p>
    <label>Where messages go</label>
    <div class="grid" style="margin-bottom:.5rem"><button class="${h.mode !== 'public' ? '' : 'secondary'} sm" data-hact="private">🔒 Only me (testing)</button><button class="${h.mode === 'public' ? '' : 'secondary'} sm" data-hact="public">📣 AGM Group (public)</button></div>
    <div class="small muted" style="margin-bottom:.5rem">${h.mode === 'public' ? 'Messages go to <b>AGM Group</b>; everyone on Markups is notified.' : 'Messages go to your private chat <b>“Job tracker (only you)”</b> – only you are notified. Approve the day\'s total from there to post it in the AGM Group.'}</div>
    <label>Address (POST)</label><div class="row" style="gap:.4rem;flex-wrap:nowrap"><input readonly value="${esc(h.url)}" style="font-size:.8rem"><button class="secondary sm" data-hcopy="url">Copy</button></div>
    <label style="margin-top:.5rem">Key (header X-Atlas-Key)</label><div class="row" style="gap:.4rem;flex-wrap:nowrap"><input readonly value="${esc(h.key)}" style="font-size:.8rem;font-family:monospace"><button class="secondary sm" data-hcopy="key">Copy</button></div>
    <label style="margin-top:.5rem">JSON it accepts</label><code class="small" style="display:block;background:var(--bg);padding:.5rem;border-radius:8px">{"user":"Raheel","job":"Spring Run Apartments","date":"18-Nov-2026","text":"optional"}</code>
    <div class="small muted" style="margin-top:.4rem">${h.count ? `${h.count} message${h.count > 1 ? 's' : ''} received${h.lastAt ? ` · last ${esc(chatTime(h.lastAt))}` : ''}` : 'No messages received yet.'}</div>
    <div class="grid" style="margin-top:.6rem">
      <button data-hact="${h.enabled ? 'off' : 'on'}" class="${h.enabled ? 'secondary' : ''}">${h.enabled ? 'Turn off' : '✅ Turn on'}</button>
      <button class="secondary" data-hcopy="script">📋 Copy userscript</button>
      <button class="secondary" data-htest ${h.enabled ? '' : 'disabled'}>Send test message</button>
      <button class="ghost" data-hact="regen">🔄 New key (old one stops)</button>
    </div></div>`;
  const vals = { url: h.url, key: h.key, script };
  box.querySelectorAll('[data-hcopy]').forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(vals[b.dataset.hcopy]); toast('Copied'); } catch { toast('Could not copy – select and copy it by hand', true); } });
  box.querySelectorAll('[data-hact]').forEach((b) => b.onclick = () => {
    if (b.dataset.hact === 'regen' && !confirm('Make a new key? The userscript will need the new key.')) return;
    withBtn(b, () => hookCard(box, b.dataset.hact));
  });
  box.querySelector('[data-htest]').onclick = (e) => withBtn(e.target, async () => {
    const r = await fetch('/api/hook/message', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Atlas-Key': h.key }, body: JSON.stringify({ user: S.me.name, job: 'Test job', date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-'), text: 'Test from settings' }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Failed');
    toast(`Posted in ${j.group} · ${j.notified} notified`); hookCard(box);
  });
}
/* ---------- notification log (owner only): who got what, and "post to AGM Group" ---------- */
async function notifLogCard(box, username, name) {
  box.innerHTML = `<div class="card"><h2>🔔 Notifications ${username ? `sent to ${esc(name)}` : 'sent to everyone'}</h2><div class="small muted">Only you can see this.</div>${loaderHTML()}</div>`;
  let r;
  try { r = await api('/api/owner/notifications' + (username ? '?username=' + encodeURIComponent(username) : '')); } catch (e) { box.innerHTML = `<div class="card"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  const paint = () => {
    const pick = S.notifWho || '';
    const people = [...new Map(r.list.map((x) => [x.username, x.name])).entries()];
    const list = username ? r.list : r.list.filter((x) => !pick || x.username === pick);
    box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🔔 Notifications${username ? ` sent to ${esc(name)}` : ''}</h2><span class="small muted">${list.length} shown</span></div>
      <div class="small muted" style="margin:.2rem 0 .5rem">Only you can see this. Tap <b>📣 Post to ${esc(r.agm || 'AGM Group')}</b> to share one with everyone.</div>
      ${username ? '' : `<select id="nlWho" style="margin-bottom:.5rem"><option value="">Everyone</option>${people.map(([u, n]) => `<option value="${esc(u)}" ${pick === u ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`}
      ${list.length ? `<ul class="nlog">${list.map((x) => `<li>
        <div class="row between"><b>${esc(x.title)}</b><span class="small muted">${esc(chatTime(x.at))}</span></div>
        ${x.body ? `<div class="small">${esc(x.body)}</div>` : ''}
        <div class="row between" style="margin-top:.3rem"><span class="small">${username ? '' : `👤 ${esc(x.name)} · `}${x.devices ? `<span class="ok-t">📱 reached ${x.devices} phone${x.devices > 1 ? 's' : ''}</span>` : '<span class="warn-t">⚠️ not delivered – notifications off on their phone</span>'}</span>
          ${x.postedAt ? `<span class="small ok-t">✅ posted ${esc(chatTime(x.postedAt))}</span>` : `<button class="sm secondary" data-share="${esc(x.id)}">📣 Post to ${esc(r.agm || 'AGM Group')}</button>`}</div></li>`).join('')}</ul>`
        : '<p class="muted">No notifications yet.</p>'}</div>`;
    box.querySelector('#nlWho')?.addEventListener('change', (e) => { S.notifWho = e.target.value; paint(); });
    box.querySelectorAll('[data-share]').forEach((b) => b.onclick = () => {
      const x = r.list.find((y) => y.id === b.dataset.share);
      const def = `📣 ${x.name}: ${x.title}${x.body ? '\n' + x.body : ''}`;
      openModal(`<h2>📣 Post to ${esc(r.agm || 'AGM Group')}</h2>
        <p class="small muted">Everyone in the group will see this message from you${r.agm ? '' : ' (the group will be created with everyone)'}. You can change the text first.</p>
        <textarea id="shTxt" rows="4" maxlength="2000">${esc(def)}</textarea>
        <div class="grid" style="margin-top:.6rem"><button id="shGo">✅ Approve &amp; post</button><button class="secondary" id="shX">Cancel</button></div>`, (m) => {
        m.querySelector('#shX').onclick = closeModal;
        m.querySelector('#shGo').onclick = (e) => withBtn(e.target, async () => {
          const res = await api(`/api/owner/notifications/${x.id}/share`, { method: 'POST', body: { text: m.querySelector('#shTxt').value } });
          x.postedAt = Date.now(); r.agm = res.group; closeModal(); toast(`Posted in ${res.group} 📣`); paint();
        });
      });
    });
  };
  paint();
}
/* =================================================================== */
/* OWNER REPORTS: profit by month + backup money                        */
/* =================================================================== */
const shortMonth = (m) => fmtDate(m + '-01', { month: 'short' }) + (m.endsWith('-01') ? " '" + m.slice(2, 4) : '');
const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const signedMoney = (n) => (n < 0 ? '−' : '') + money(Math.abs(n));

async function ownerReports(v) {
  const cur = curMonth();
  S.rep = S.rep || { preset: 6, from: addMonths(cur, -5), to: cur };
  const R = S.rep;
  if (R.preset === 'year') { R.from = cur.slice(0, 4) + '-01'; R.to = cur; }
  else if (R.preset !== 'custom') { R.from = addMonths(cur, -(R.preset - 1)); R.to = cur; }
  const [h, rs] = await Promise.all([api(`/api/owner/profit-history?from=${R.from}&to=${R.to}`), api('/api/owner/reserve')]);
  const rows = h.months;
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const tot = { income: sum('income'), costs: sum('costs'), profit: sum('profit') };
  let bk = { months: 3, cash: '', half: false, off: [], offExp: [], extra: '' };
  try { bk = { ...bk, ...JSON.parse(localStorage.getItem('ownerBackup') || '{}') }; } catch {}
  v.innerHTML = `
    <div class="card chart-card">
      <h2 style="margin:0">📈 Profit by month</h2>
      <div class="chips proj-pick" style="margin-top:.6rem">${[[3, 'Last 3 months'], [6, 'Last 6'], [12, 'Last 12'], ['year', 'This year'], ['custom', 'Custom']].map(([k, l]) => `<button type="button" class="chip-btn ${R.preset === k ? 'on' : ''}" data-preset="${k}">${l}</button>`).join('')}</div>
      ${R.preset === 'custom' ? `<div class="fields" style="margin-top:.5rem"><div><label>From</label><input type="month" id="rFrom" value="${R.from}" max="${cur}"></div><div><label>To</label><input type="month" id="rTo" value="${R.to}" max="${cur}"></div></div>` : ''}
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat info"><div class="v money">${money(tot.income)}</div><div class="l">Income (${rows.length} months)</div></div>
        <div class="stat"><div class="v money">${money(tot.costs)}</div><div class="l">Costs</div></div>
        <div class="stat ${tot.profit >= 0 ? 'ok' : 'bad'}"><div class="v money">${signedMoney(tot.profit)}</div><div class="l">Profit · group total</div></div>
        <div class="stat"><div class="v money">${signedMoney(rows.length ? tot.profit / rows.length : 0)}</div><div class="l">Average profit / month</div></div>
      </div>
      <div class="legend" style="margin-top:.8rem"><span><i style="background:${SERIES[0]}"></i>Income</span><span><i style="background:${SERIES[1]}"></i>Costs</span><span><i class="dotkey" style="background:${SERIES[2]}"></i>Profit</span></div>
      <div class="chart-wrap" data-ph></div>
      <details class="small" style="margin-top:.5rem"><summary>Show as table</summary><div class="table-wrap"><table>
        <thead><tr><th>Month</th><th>Income</th><th>Salaries</th><th>Expenses</th><th>Profit</th></tr></thead>
        <tbody>${rows.map((x) => `<tr><td>${esc(fmtMonth(x.month))}</td><td>${money(x.income)}</td><td>${money(x.salaries)}</td><td>${money(x.expenses)}</td><td><b>${signedMoney(x.profit)}</b>${x.profitTyped ? ' <span class="muted">(typed)</span>' : ''}</td></tr>`).join('')}
        <tr><td><b>Total</b></td><td><b>${money(tot.income)}</b></td><td><b>${money(sum('salaries'))}</b></td><td><b>${money(sum('expenses'))}</b></td><td><b>${signedMoney(tot.profit)}</b></td></tr></tbody></table></div></details>
      <p class="small muted" style="margin-bottom:0">Costs = salaries you typed + split salaries (e.g. Raheel) + office expenses of that month. Months where you typed the profit use that profit.</p>
    </div>
    <div class="card chart-card" id="bkCard">
      <h2 style="margin:0">🛟 Backup money — no project income</h2>
      <p class="small muted">How much cash you need to keep the office running if no project brings money in.</p>
      <div class="fields">
        <div><label>Months to cover</label><input type="number" id="bkMonths" min="1" max="12" value="${bk.months}"></div>
        <div><label>Cash you have now (Rs)</label><input type="number" id="bkCash" min="0" value="${bk.cash}" placeholder="0"></div>
      </div>
      <label class="inline-check" style="margin-top:.6rem;font-weight:600"><input type="checkbox" id="bkHalf" ${bk.half ? 'checked' : ''}> Pay staff <b>half salary</b> during this time</label>
      <h3 style="margin:.8rem 0 .2rem">Salaries</h3>
      <div class="pick-list">${rs.people.filter((p) => p.salary > 0).map((p) => `<label class="pick"><input type="checkbox" data-bkp="${esc(p.username)}" ${bk.off.includes(p.username) ? '' : 'checked'}><span><b>${esc(p.name)}</b>${p.role === 'admin' ? ' <span class="pill off">admin</span>' : ''}<br><span class="small muted" data-bkpnote="${esc(p.username)}"></span></span><b class="money" data-bkpamt="${esc(p.username)}"></b><span></span></label>`).join('') || '<p class="small muted">No salaries set on profiles.</p>'}</div>
      <h3 style="margin:.8rem 0 .2rem">Monthly office expenses</h3>
      <div class="pick-list">${rs.recurring.map((t) => `<label class="pick"><input type="checkbox" data-bke="${esc(t.id)}" ${bk.offExp.includes(t.id) ? '' : 'checked'}><span><b>${esc(t.name)}</b><br><span class="small muted">${esc(t.category)}</span></span><b class="money">${money(t.amount)}</b><span></span></label>`).join('') || '<p class="small muted">No monthly expenses yet (Expenses → tick “Repeats every month”).</p>'}</div>
      <div class="fields" style="margin-top:.5rem"><div class="full"><label>Other monthly costs (Rs)</label><input type="number" id="bkExtra" min="0" value="${bk.extra}" placeholder="0"></div></div>
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat"><div class="v money" id="bkBurn"></div><div class="l">Cost per month</div></div>
        <div class="stat warn"><div class="v money" id="bkNeed"></div><div class="l" id="bkNeedL"></div></div>
        <div class="stat" id="bkGapBox"><div class="v money" id="bkGap"></div><div class="l" id="bkGapL"></div></div>
        <div class="stat info"><div class="v" id="bkCover"></div><div class="l">Months your cash covers</div></div>
      </div>
      <div class="legend" style="margin-top:.8rem"><span><i style="background:${SERIES[0]}"></i>Salaries</span><span><i style="background:${SERIES[1]}"></i>Office expenses</span><span><i class="tline"></i>Cash you have</span></div>
      <div class="chart-wrap" data-bk></div>
      <p class="small muted" style="margin-bottom:0">Each column is the total needed by the end of that month. Uses each person's normal salary from their profile.</p>
    </div>`;
  v.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => { const k = b.dataset.preset; R.preset = k === 'year' || k === 'custom' ? k : Number(k); renderView(); });
  const rf = v.querySelector('#rFrom'), rt = v.querySelector('#rTo');
  if (rf) [rf, rt].forEach((i) => i.onchange = () => { if (rf.value && rt.value && rf.value <= rt.value) { R.from = rf.value; R.to = rt.value; renderView(); } });

  // ---- profit chart: grouped columns (income, costs) + profit line, one Rs axis, zero baseline
  (() => {
    const wrap = v.querySelector('[data-ph]');
    const W = Math.max(290, wrap.clientWidth || 320), H = 230, L = 50, Rr = 8, T = 10, B = 24;
    const vals = rows.flatMap((x) => [x.income, x.costs, x.profit]);
    const hi = niceMax(Math.max(1, ...vals)), lo = Math.min(0, ...vals) < 0 ? -niceMax(-Math.min(...vals)) : 0;
    const y = (n) => T + (H - T - B) * (hi - n) / (hi - lo);
    const band = (W - L - Rr) / Math.max(1, rows.length);
    const bw = Math.max(3, Math.min(20, (band - 8) / 2));
    let g = '';
    for (let i = 0; i <= 4; i++) { const n = lo + ((hi - lo) / 4) * i; g += `<line x1="${L}" x2="${W - Rr}" y1="${y(n)}" y2="${y(n)}" class="grid"/><text x="${L - 5}" y="${y(n) + 3.5}" class="axis" text-anchor="end">${Math.abs(n) >= 1000 ? (n < 0 ? '−' : '') + num(Math.abs(n) / 1000) + 'K' : num(n)}</text>`; }
    let bars = '', pts = [], hits = '';
    rows.forEach((x, i) => {
      const cx = L + band * i + band / 2;
      const col = (val, dx, color) => { const top = y(Math.max(0, val)), h2 = Math.abs(y(val) - y(0)); return h2 > 0 ? (val >= 0 ? `<path d="${topRounded(cx + dx, top, bw, h2)}" fill="${color}"/>` : `<rect x="${cx + dx}" y="${y(0)}" width="${bw}" height="${h2}" rx="2" fill="${color}"/>`) : ''; };
      bars += col(x.income, -bw - 1, SERIES[0]) + col(x.costs, 1, SERIES[1]);
      pts.push([cx, y(x.profit)]);
      g += `<text x="${cx}" y="${H - 6}" class="axis" text-anchor="middle">${esc(shortMonth(x.month))}</text>`;
      hits += `<rect x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" data-mo="${x.month}"/>`;
    });
    const line = pts.length > 1 ? `<path d="M${pts.map((p2) => p2.join(',')).join('L')}" fill="none" stroke="${SERIES[2]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '';
    const dots = pts.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="4.5" fill="${SERIES[2]}" stroke="#fff" stroke-width="2"/>`).join('');
    wrap.innerHTML = svgEl(W, H, `${g}<line x1="${L}" x2="${W - Rr}" y1="${y(0)}" y2="${y(0)}" class="base"/>${bars}${line}${dots}<g class="hits">${hits}</g>`, 'Income, costs and profit by month') + '<div class="tip hidden"></div>';
    const tip = wrap.querySelector('.tip');
    wrap.querySelectorAll('[data-mo]').forEach((r) => {
      const show = (ev) => {
        const x = rows.find((z) => z.month === r.dataset.mo);
        tip.innerHTML = `<b>${esc(fmtMonth(x.month))}</b><div class="tt-row"><i style="background:${SERIES[0]}"></i><span>Income</span><b>${money(x.income)}</b></div><div class="tt-row"><i style="background:${SERIES[1]}"></i><span>Costs</span><b>${money(x.costs)}</b></div><div class="tt-row tt-total"><span>Profit${x.profitTyped ? ' (typed)' : ''}</span><b>${signedMoney(x.profit)}</b></div>`;
        tip.classList.remove('hidden');
        const bx = wrap.getBoundingClientRect(); const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - bx.left;
        tip.style.left = Math.min(Math.max(4, px - tip.offsetWidth / 2), bx.width - tip.offsetWidth - 4) + 'px';
        wrap.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); r.classList.add('hl');
      };
      r.addEventListener('pointerenter', show); r.addEventListener('pointermove', show); r.addEventListener('click', show);
    });
    wrap.addEventListener('pointerleave', () => { tip.classList.add('hidden'); wrap.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); });
  })();

  // ---- backup money: cumulative stacked columns + cash line
  const bkCalc = () => {
    const st = { months: Math.max(1, Math.min(12, Number(v.querySelector('#bkMonths').value) || 3)), cash: v.querySelector('#bkCash').value, half: v.querySelector('#bkHalf').checked,
      off: [...v.querySelectorAll('[data-bkp]:not(:checked)')].map((c2) => c2.dataset.bkp), offExp: [...v.querySelectorAll('[data-bke]:not(:checked)')].map((c2) => c2.dataset.bke), extra: v.querySelector('#bkExtra').value };
    try { localStorage.setItem('ownerBackup', JSON.stringify(st)); } catch {}
    let sal = 0;
    for (const p of rs.people.filter((x) => x.salary > 0)) {
      const amt = p.role === 'staff' && st.half ? Math.ceil(p.salary / 2) : p.salary;
      v.querySelector(`[data-bkpamt="${p.username}"]`).textContent = money(amt);
      v.querySelector(`[data-bkpnote="${p.username}"]`).textContent = p.role === 'staff' && st.half ? `half of ${money(p.salary)}` : 'full salary';
      if (!st.off.includes(p.username)) sal += amt;
    }
    const exp = rs.recurring.filter((t) => !st.offExp.includes(t.id)).reduce((a, t) => a + t.amount, 0) + (Number(st.extra) || 0);
    const burn = sal + exp, need = burn * st.months, cash = Number(st.cash) || 0;
    v.querySelector('#bkBurn').textContent = money(burn);
    v.querySelector('#bkNeed').textContent = money(need); v.querySelector('#bkNeedL').textContent = `Needed for ${st.months} month${st.months > 1 ? 's' : ''}`;
    v.querySelector('#bkGap').textContent = money(Math.abs(need - cash));
    v.querySelector('#bkGapL').textContent = need > cash ? 'Still need to save' : 'Extra beyond the backup';
    v.querySelector('#bkGapBox').className = 'stat ' + (need > cash ? 'bad' : 'ok');
    v.querySelector('#bkCover').textContent = burn ? (cash / burn).toFixed(1) : '—';
    // chart
    const wrap = v.querySelector('[data-bk]');
    const W = Math.max(290, wrap.clientWidth || 320), H = 210, L = 50, Rr = 8, T = 10, B = 24;
    const hi = niceMax(Math.max(1, need, cash));
    const y = (n) => T + (H - T - B) * (1 - n / hi);
    const band = (W - L - Rr) / st.months, bw = Math.min(40, band * 0.55);
    let g = '';
    for (let i = 0; i <= 4; i++) { const n = (hi / 4) * i; g += `<line x1="${L}" x2="${W - Rr}" y1="${y(n)}" y2="${y(n)}" class="grid"/><text x="${L - 5}" y="${y(n) + 3.5}" class="axis" text-anchor="end">${n >= 1000 ? num(n / 1000) + 'K' : num(n)}</text>`; }
    let bars = '';
    for (let i = 1; i <= st.months; i++) {
      const cx = L + band * (i - 0.5) - bw / 2;
      const s1 = sal * i, s2 = exp * i;
      const ySal = y(s1), hSal = y(0) - ySal;
      const yExp = y(s1 + s2), hExp = Math.max(0, ySal - yExp - 2);
      if (hSal > 0) bars += s2 > 0 ? `<rect x="${cx}" y="${ySal}" width="${bw}" height="${hSal}" fill="${SERIES[0]}"/>` : `<path d="${topRounded(cx, ySal, bw, hSal)}" fill="${SERIES[0]}"/>`;
      if (s2 > 0) bars += `<path d="${topRounded(cx, yExp, bw, hExp)}" fill="${SERIES[1]}"/>`;
      bars += `<text x="${cx + bw / 2}" y="${yExp - 5}" class="val" text-anchor="middle">${num(Math.round((s1 + s2) / 1000))}K</text>`;
      g += `<text x="${cx + bw / 2}" y="${H - 6}" class="axis" text-anchor="middle">Month ${i}</text>`;
    }
    const cashLine = cash ? `<line x1="${L}" x2="${W - Rr}" y1="${y(cash)}" y2="${y(cash)}" class="tline-svg"/><text x="${W - Rr}" y="${y(cash) - 4}" class="axis" text-anchor="end">cash ${num(Math.round(cash / 1000))}K</text>` : '';
    wrap.innerHTML = svgEl(W, H, `${g}<line x1="${L}" x2="${W - Rr}" y1="${y(0)}" y2="${y(0)}" class="base"/>${bars}${cashLine}`, 'Backup money needed by month');
  };
  v.querySelectorAll('#bkMonths, #bkCash, #bkExtra').forEach((i) => i.addEventListener('input', bkCalc));
  v.querySelectorAll('#bkHalf, [data-bkp], [data-bke]').forEach((i) => i.addEventListener('change', bkCalc));
  bkCalc();
}


/** Owner extra on a profile: tap a badge to congratulate the person in the AGM Group. */
window.ownerProfileExtras = (box, a, p) => {
  if (!a.badges.length) return;
  const wrap = box.querySelector('.pm-badges');
  wrap.innerHTML = a.badges.map((b) => `<button type="button" class="pm-badge" data-sharebadge="${esc(b.id)}" title="Share in AGM Group">${b.icon} ${esc(b.name)} 📣</button>`).join('');
  wrap.insertAdjacentHTML('afterend', '<div class="small muted" style="margin-top:.3rem">Tap a badge to congratulate them in the AGM Group</div>');
  box.querySelectorAll('[data-sharebadge]').forEach((bt) => bt.onclick = () => {
    const b = a.badges.find((y) => y.id === bt.dataset.sharebadge);
    shareBadgeModal({ title: `${p.name} – ${b.name}`, text: `🏅 Congratulations ${p.name}! 🎉\n${b.icon} ${b.name} — ${b.how}.\nShabash, keep it up! 👏`, agm: null,
      go: (text) => api('/api/owner/shoutouts', { method: 'POST', body: { username: p.username, badgeId: b.id, action: 'post', text } }) });
  });
};

/** Owner-only cards placed into shared screens. */
window.ownerExtras = {
  home: (v) => { const so = document.createElement('div'); v.prepend(so); shoutoutsCard(so, { onlyPending: true }); },
  staff: (v, u) => { const box = document.createElement('div'); v.appendChild(box); notifLogCard(box, u.username, u.name); },
  settings: (el) => { if (!el) return; el.innerHTML = '<div id="moveBox"></div><div id="storeBox"></div><div id="hookBox"></div><div id="relayBox"></div>'; moveDbCard(el.querySelector('#moveBox')); storageCard(el.querySelector('#storeBox')); hookCard(el.querySelector('#hookBox')); relayCard(el.querySelector('#relayBox')); },
};

/* ---------- markups: month-end forecast, profit, and a bonus for markups above target (owner only) ---------- */
async function markupsBonusCard(el) {
  if (!el) return;
  let f;
  try { f = await api('/api/owner/markups-forecast?month=' + S.month); } catch { return; }
  if (!f || !f.people.length) return;
  let mode = f.bonus.mode || 'each', amount = f.bonus.amount || 0;
  const rs = (n) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
  const bonusOf = (extra) => (mode === 'per10' ? Math.floor(extra / 10) * amount : extra * amount);
  const paint = () => {
    // bonus = what is actually done above the target (no month-end guess)
    const rows = f.people.map((x) => { const extra = Math.max(0, x.done - x.target); return { ...x, extra, bonus: bonusOf(extra) }; });
    const bonusTotal = rows.reduce((a, x) => a + x.bonus, 0);
    const extraTotal = rows.reduce((a, x) => a + x.extra, 0);
    el.innerHTML = `<div class="goal-card" style="margin-bottom:.7rem">
      <div class="row between"><b>🎁 Markups bonus</b><span class="small muted">🔒 only you</span></div>
      <div class="small muted">Each markup earns ${rs(f.rate)}. Bonus is paid only on markups actually done above each person's target.</div>
      <div class="bonus-set"><label class="small"><b>Bonus</b></label>
        <span class="row" style="gap:.3rem;flex-wrap:nowrap">Rs <input id="bnAmt" inputmode="numeric" value="${amount || ''}" placeholder="0" style="width:5.5rem"></span>
        <select id="bnMode"><option value="each" ${mode === 'each' ? 'selected' : ''}>per markup above target</option><option value="per10" ${mode === 'per10' ? 'selected' : ''}>per 10 markups above target</option></select>
        <button type="button" class="sm" id="bnSave">Save</button></div>
      <table class="pv-tab"><thead><tr><th>Person</th><th>Done / target</th><th>Extra</th><th>Bonus</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td>${esc(x.name.split(' ')[0])}<br><span class="muted small">${num(x.perDay)}/day</span></td><td>${num(x.done)} / ${num(x.target)}</td><td>${x.extra ? `<b class="ok-t">+${num(x.extra)}</b>` : `<span class="small muted">${num(Math.max(0, x.target - x.done))} to go</span>`}</td><td><b>${x.bonus ? rs(x.bonus) : '–'}</b></td></tr>`).join('')}
      </tbody></table>
      ${amount ? `<div class="small" style="margin-top:.4rem">Bonus earned so far <b>${rs(bonusTotal)}</b> for ${num(extraTotal)} markups above target (worth ${rs(extraTotal * f.rate)}) → staff get <b>${extraTotal * f.rate ? Math.round((bonusTotal / (extraTotal * f.rate)) * 100) : 0}%</b> of the extra.</div>` : '<div class="small muted" style="margin-top:.4rem">Type a bonus amount to see what each person would get and the profit left.</div>'}
      <div class="small muted" style="margin-top:.3rem">Targets here are each person's 350-minimum share. Nothing is shown to staff until you announce it.</div></div>`;
    const A = el.querySelector('#bnAmt'), M = el.querySelector('#bnMode');
    A.oninput = () => { amount = Number(A.value.replace(/[^\d.]/g, '')) || 0; const pos = A.selectionStart; paint(); const n = el.querySelector('#bnAmt'); n.focus(); try { n.setSelectionRange(pos, pos); } catch {} };
    M.onchange = () => { mode = M.value; paint(); };
    el.querySelector('#bnSave').onclick = (e) => withBtn(e.target, async () => { await api('/api/owner/markups-bonus', { method: 'PUT', body: { mode, amount } }); toast('Bonus saved'); });
  };
  paint();
}

/* ---------- move everything to a new database (owner only; shows once NEW_DATABASE_URL is set) ---------- */
async function moveDbCard(el) {
  const LBL = { app_state: 'Company data (attendance, work, salaries, deals…)', state_backups: 'Daily backups', chat_messages: 'Chat messages & pictures', chat_receipts: 'Chat ticks', presence: 'Online status', notif_log: 'Notifications', avatars: 'Profile photos' };
  const table = (r) => `<table class="pv-tab" style="margin-top:.4rem"><thead><tr><th>Part</th><th>Old</th><th>New</th><th></th></tr></thead><tbody>${Object.keys(r.from).map((t) => `<tr><td>${esc(LBL[t] || t)}</td><td>${num(r.from[t])}</td><td>${num(r.to[t])}</td><td>${r.from[t] === r.to[t] ? '✅' : '⏳'}</td></tr>`).join('')}</tbody></table>`;
  const draw = (inner) => { el.innerHTML = `<div class="card"><h2 style="margin:0 0 .3rem">🚚 Move to the new database</h2>${inner}</div>`; };
  let st; try { st = await api('/api/owner/storage'); } catch (e) { draw(`<p class="bad-t small">Couldn't check: ${esc(e.message)}</p>`); return; }
  if (!st.newDb) { draw('<p class="small muted">⏳ Not ready: the app can\'t see <b>NEW_DATABASE_URL</b> yet. In Vercel, check it is saved for <b>Production</b> in this project, then Deployments → ⋯ → <b>Redeploy</b>, wait for Ready and reload this page.</p>'); return; }
  const start = async () => {
    draw('<p class="small muted">Checking the new database…</p>');
    let r; try { r = await api('/api/owner/move-db', { method: 'POST', body: { step: 'check' } }); } catch (e) { draw(`<p class="bad-t small">${esc(e.message)}</p>`); return; }
    draw(`<p class="small">New database: <b>${esc(r.host)}</b> ${r.empty ? '(empty)' : '<span class="warn-t">(already has a copy)</span>'}</p>
      <p class="small muted">Copies everything from the current database. Nothing is deleted there, and the app keeps using it until you change DATABASE_URL in Vercel. Changes are paused for about a minute while copying.</p>
      ${table(r)}${r.empty ? '' : '<label class="inline-check small" style="margin-top:.4rem"><input type="checkbox" id="mvRep"> Replace the copy in the new database</label>'}
      <button class="block" id="mvGo" style="margin-top:.6rem">Copy everything now</button>`);
    el.querySelector('#mvGo').onclick = () => run(!!el.querySelector('#mvRep')?.checked);
  };
  const run = async (replace) => {
    if (!confirm('Copy everything to the new database now? Changes pause for about a minute.')) return;
    const log = (t) => draw(`<p class="small">${t}</p>`);
    try {
      const s0 = await api('/api/owner/move-db', { method: 'POST', body: { step: 'start', replace } });
      for (const t of s0.tables.filter((x) => x !== 'app_state')) {
        let off = 0, n = 0;
        while (off !== null) { log(`Copying <b>${esc(LBL[t] || t)}</b>… ${num(n)}`); const c = await api('/api/owner/move-db', { method: 'POST', body: { step: 'copy', table: t, offset: off } }); n += c.copied; off = c.next; }
      }
      log('Copying company data and checking…');
      const f = await api('/api/owner/move-db', { method: 'POST', body: { step: 'finish' } });
      draw(`${f.ok ? '<div class="notice ok">✅ <b>Everything copied and checked.</b> Now in Vercel → Settings → Environment Variables, put the new link in <b>DATABASE_URL</b> and redeploy.</div>' : '<div class="notice warn">⚠️ Some parts don\'t match – don\'t switch yet. Press “Check again” or copy again.</div>'}
        ${table(f)}<button class="ghost block" id="mvAgain" style="margin-top:.5rem">Check again</button>`);
      el.querySelector('#mvAgain').onclick = start;
    } catch (e) {
      await api('/api/owner/move-db', { method: 'POST', body: { step: 'cancel' } }).catch(() => {});
      draw(`<p class="bad-t small">Stopped: ${esc(e.message)}. Nothing was changed in the current database – the app keeps working. You can try again.</p><button class="ghost block" id="mvAgain">Try again</button>`);
      el.querySelector('#mvAgain').onclick = start;
    }
  };
  start();
}

/* ---------- late insights (owner only): patterns per person and what could help next month ---------- */
async function lateInsightsView(el) {
  el.innerHTML = '<div class="card"><p class="muted small">Looking at the month…</p></div>';
  const d = await api('/api/owner/late-insights?month=' + S.month);
  const focus = ['usman', 'gull', 'hamza'];
  const ppl = [...d.people].sort((a, b) => (focus.includes(b.username) - focus.includes(a.username)) || b.minutes - a.minutes);
  const bar = (n, max) => `<span style="display:inline-block;height:.55rem;border-radius:3px;background:var(--warn,#d97706);width:${max ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></span>`;
  const delta = (now, before, lowerIsBetter = true) => { if (before == null) return ''; const dd = now - before; if (!dd) return '<span class="muted">same as last month</span>'; const good = lowerIsBetter ? dd < 0 : dd > 0; return `<span class="${good ? 'ok-t' : 'bad-t'}">${dd > 0 ? '▲' : '▼'} ${Math.abs(dd)} vs last month</span>`; };
  const person = (p) => {
    const bk = p.buckets, maxB = Math.max(1, ...Object.values(bk));
    const rows = [['On time', bk.onTime], ['1–5 min', bk.m1_5], ['6–15 min', bk.m6_15], ['16–30 min', bk.m16_30], ['31–60 min', bk.m31_60], ['60+ min', bk.m60]];
    const days = p.byDay.filter((x) => x.came);
    return `<div class="card">
      <div class="row between"><h2 style="margin:0">${esc(p.name)}</h2><span class="small ${p.pct >= 50 ? 'bad-t' : p.pct >= 25 ? 'warn-t' : 'ok-t'}"><b>${p.lates}</b> late of ${p.came} days (${p.pct}%)</span></div>
      <div class="grid stats" style="margin-top:.5rem">
        <div class="stat ${p.lates ? 'warn' : ''}"><div class="v">${p.lates}</div><div class="l">Late days<br><span class="small">${delta(p.lates, p.prev.came ? p.prev.lates : null)}</span></div></div>
        <div class="stat"><div class="v">${num(p.minutes)}</div><div class="l">Minutes late in total</div></div>
        <div class="stat"><div class="v">${p.median}</div><div class="l">Usual minutes late<br><span class="small muted">avg ${p.avg} · worst ${p.max}</span></div></div>
        ${p.cut != null ? `<div class="stat bad"><div class="v money">${money(p.cut)}</div><div class="l">Cut for short time</div></div>` : ''}
      </div>
      ${p.tips.length ? `<h3 style="margin:.8rem 0 .3rem">What stands out</h3><ul class="list">${p.tips.map((t) => `<li><b>${esc(t.t)}</b><br><span class="small">💡 ${esc(t.fix)}</span></li>`).join('')}</ul>` : '<p class="small muted">Not enough days yet to see a pattern.</p>'}
      <details style="margin-top:.6rem"><summary class="small">How late, by day and by shift start</summary>
        <table class="pv-tab" style="margin-top:.4rem"><tbody>${rows.map(([l, n]) => `<tr><td>${l}</td><td style="width:55%">${bar(n, maxB)}</td><td>${n}</td></tr>`).join('')}</tbody></table>
        <table class="pv-tab" style="margin-top:.6rem"><thead><tr><th>Day</th><th>Came</th><th>Late</th><th>Min</th></tr></thead><tbody>${days.map((x) => `<tr><td>${x.day}</td><td>${x.came}</td><td>${x.late}</td><td>${x.minutes}</td></tr>`).join('')}</tbody></table>
        ${p.byStart.length > 1 ? `<table class="pv-tab" style="margin-top:.6rem"><thead><tr><th>Shift starts</th><th>Came</th><th>Late</th><th>Min</th></tr></thead><tbody>${p.byStart.map((x) => `<tr><td>${esc(x.start)}</td><td>${x.came}</td><td>${x.late}</td><td>${x.minutes}</td></tr>`).join('')}</tbody></table>` : ''}
        <p class="small muted" style="margin-top:.4rem">After a day off: ${p.afterOff.late}/${p.afterOff.came} late · other days: ${p.normal.late}/${p.normal.came} · 1st half: ${p.firstHalf.late}/${p.firstHalf.came} · 2nd half: ${p.secondHalf.late}/${p.secondHalf.came}${p.early ? ` · left early ${p.early}× (${p.earlyMinutes} min)` : ''}${p.noOut ? ` · no punch-out ${p.noOut}×` : ''}${p.absents ? ` · absent ${p.absents}` : ''}</p>
      </details>
      <details style="margin-top:.4rem"><summary class="small">Every day (${p.days.length})</summary>
        <table class="pv-tab" style="margin-top:.4rem"><thead><tr><th>Date</th><th>Shift</th><th>In</th><th>Late</th></tr></thead><tbody>${p.days.map((x) => `<tr><td>${esc(x.wd)} ${+x.date.slice(8)}</td><td>${esc(x.start || '')}</td><td>${x.in ? esc(fmtTime(x.in)) : '–'}</td><td class="${x.late > 15 ? 'bad-t' : x.late ? 'warn-t' : 'ok-t'}">${x.late ? x.late + ' min' : '✓'}</td></tr>`).join('')}</tbody></table>
        ${p.notes.length ? `<p class="small" style="margin-top:.4rem"><b>Notes on late days:</b><br>${p.notes.map((n) => `${esc(fmtDate(n.date))}: ${esc(n.note)}`).join('<br>')}</p>` : '<p class="small muted" style="margin-top:.4rem">No reasons were written on late days – the app only knows the times, not why.</p>'}
      </details>
    </div>`;
  };
  el.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">⏰ Late insights</h2>${monthPicker('li')}</div>
    <p class="small muted" style="margin:.4rem 0 0">Late = punched in more than ${d.grace} min after the shift start. Limit ${d.lateLimit} lates a month, then each late cuts 1 hour of pay. Only you can see this.</p></div>
    ${ppl.map(person).join('') || '<div class="card muted">No staff with attendance rules.</div>'}`;
  bindMonthPicker(el, () => lateInsightsView(el));
}

/** Owner: monthly target per project for the goal year. Markups covers every salary; the year goal is flexible
 *  (a weak month moves its gap to the months after); extra work goes to projects that still have room. */
function targetsHTML(T, short, rs, g) {
  if (!T || !T.rows?.length) return '';
  const u = (x) => (x.unit === 'hours' ? 'h' : esc(x.unit || ''));
  const mk = T.markups;
  const flex = g && g.flexYear ? `<div class="small" style="margin:.3rem 0">📅 <b>This month's goal ${short(g.monthly)}</b> = year goal ${short(g.yearly)} − made so far ${short(g.priorProfit)} in ${g.monthsBefore} month${g.monthsBefore === 1 ? '' : 's'}, spread over the ${12 - g.monthsBefore} month${12 - g.monthsBefore === 1 ? '' : 's'} left${g.monthly > g.baseMonthly + 1 ? ` <span class="bad-t">(+${short(g.monthly - g.baseMonthly)} carried from earlier months)</span>` : g.monthly < g.baseMonthly - 1 ? ` <span class="ok-t">(${short(g.baseMonthly - g.monthly)} less – earlier months did better)</span>` : ''}.</div>` : '';
  return `<details class="small" style="margin-top:.6rem" open><summary><b>🎯 Monthly target per project</b> (${esc(fmtMonth(T.month))})</summary>
    ${flex}
    <div class="table-wrap"><table class="calc" style="margin-top:.3rem"><thead><tr><th>Project</th><th style="text-align:right">Target</th><th style="text-align:right">Done</th><th style="text-align:right">Per day now</th></tr></thead><tbody>
    ${T.rows.map((x) => x.fixed ? `<tr><td><b>${esc(x.name)}</b><div class="muted">fixed ${short(x.income)}</div></td><td style="text-align:right">—</td><td style="text-align:right">${short(x.incomeSoFar)}</td><td></td></tr>`
      : `<tr><td><b>${esc(x.name)}</b><div class="muted">${short(x.income)} · ${x.client ? 'depends on client work' : `can do ${num(x.capacity)} ${u(x)}${x.dailyMax ? ` (most ${num(x.dailyMax)}/day)` : ''}`}${x.histAvg != null ? ` · 2026 avg ${num(x.histAvg)}` : ''}${x.clientNote ? `<br><span class="bad-t">client sent less: normal ${num(x.clientNote.normal)}</span>` : ''}</div></td>
      <td style="text-align:right"><b>${num(x.qty)} ${u(x)}</b>${x.extra > 0 ? `<div class="bad-t">+${num(x.extra)} for the goal</div>` : ''}</td>
      <td style="text-align:right">${num(x.qtySoFar)}<div class="muted">${num(x.left)} left</div></td>
      <td style="text-align:right">${x.needPerDay != null ? `<b class="${x.needPerDay > x.perDay * 1.15 ? 'bad-t' : 'ok-t'}">${num(x.needPerDay)}</b>/day<div class="muted">${x.daysLeft} day${x.daysLeft === 1 ? '' : 's'} left</div>` : '<span class="muted">month done</span>'}</td></tr>`).join('')}
    <tr><td><b>Total income</b></td><td></td><td></td><td class="money" style="text-align:right"><b>${short(T.income)}</b></td></tr>
    <tr><td>Salaries ${short(T.salaries)} + office ${short(T.expenses)}</td><td></td><td></td><td class="money" style="text-align:right">− ${short(T.cost)}</td></tr>
    <tr><td><b>Profit at these targets</b></td><td></td><td></td><td class="money ${T.profit >= T.goal ? 'ok-t' : 'bad-t'}" style="text-align:right"><b>${short(T.profit)}</b></td></tr>
    </tbody></table></div>
    ${T.shortfall > 0 ? `<div class="notice bad small" style="margin-top:.4rem">⚠️ Even with every project at what it can do, the month is short by <b>${rs(T.shortfall)}</b>. It moves to the months after.</div>` : ''}
    ${mk ? `<div class="notice small" style="margin-top:.4rem"><b>Markups: ${num(mk.cover)} markups pay every salary (${rs(T.salaries)})</b>${mk.extra > 0 ? ` + ${num(mk.extra)} more for the goal = <b>${num(mk.qty)}</b>` : ''}. Everything the other projects earn pays the office and is profit.<br>
      <span class="muted">Next month's Markups target is worked out the same way from next month's salaries. Extra goes to Markups first – but only up to the most markups that have come in a month (one at a time, so more people do not add more) – then to the other projects up to what each can do. Samih follows the client's work. The per-day numbers update with every entry.</span></div>` : ''}
  </details>`;
}

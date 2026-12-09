'use strict';
// Samvo arbetsyta. En sida med hash-routing (#/ekonomi, #/produkter/3 osv.).
// Knappar döljs efter behörighet, men all kontroll görs också på servern.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const view = $('#view');
  const dialog = $('#modal');

  const state = {
    me: null,
    meta: null,
    members: [],
    actions: {},
    forms: {},
    calMonth: null,
    taskFilter: 'all',
    txFilter: 'all',
    logArea: '',
  };

  // ---------- Hjälpfunktioner ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kr = (ore) => `${(Number(ore || 0) / 100).toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kr`;
  const krIn = (ore) => (Number(ore || 0) / 100).toString();
  const today = () => new Date().toLocaleDateString('sv-SE');
  const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
  const fmtDate = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' }).replace('.', '') : '');
  const fmtDateLong = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const fmtWhen = (iso) => {
    const d = new Date(iso);
    const day = d.toLocaleDateString('sv-SE');
    const t = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
    if (day === today()) return `idag ${t}`;
    if (day === addDays(today(), -1)) return `igår ${t}`;
    return `${fmtDate(day)} ${t}`;
  };
  const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const can = (p) => state.me && (state.me.isOwner || state.me.permissions.includes(p));
  const memberName = (id) => (state.members.find((m) => m.id === id) || {}).name || '';

  const STATUS = { todo: 'Ej påbörjad', doing: 'Pågående', done: 'Klar' };
  const PRIORITY = { low: 'Låg', normal: 'Normal', high: 'Hög' };
  const EVENT_KIND = { meeting: 'Möte', activity: 'Aktivitet', deadline: 'Deadline', other: 'Övrigt' };
  const AREA = { economy: 'Ekonomi', products: 'Produkter', team: 'Team', calendar: 'Kalender', tasks: 'Uppgifter', settings: 'Inställningar' };

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { location.href = '/konto.html'; throw new Error('Du är inte inloggad.'); }
    if (res.status === 403 && data.error === 'Du har inte tillgång till ett företag ännu.') { location.href = '/konto.html'; throw new Error(data.error); }
    if (!res.ok) throw new Error(data.error || 'Något gick fel.');
    return data;
  }

  let toastTimer = null;
  function toast(msg, error = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast${error ? ' error' : ''}`;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------- Dialog ----------
  function modal({ title, body, submit = 'Spara', onSubmit = null, extra = '', actions = {}, onOpen = null, cancel = 'Avbryt' }) {
    dialog.innerHTML = `
      <form novalidate>
        <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="btn ghost small" data-close>Stäng</button></div>
        <div class="modal-body"><div class="form-error" hidden></div>${body}</div>
        <div class="modal-foot">${extra}<span class="spacer"></span>
          <button type="button" class="btn secondary" data-close>${onSubmit ? cancel : 'Stäng'}</button>
          ${onSubmit ? `<button type="submit" class="btn">${esc(submit)}</button>` : ''}
        </div>
      </form>`;
    const form = dialog.querySelector('form');
    const err = form.querySelector('.form-error');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!onSubmit) return;
      const btn = form.querySelector('button[type=submit]');
      err.hidden = true;
      btn.disabled = true;
      try {
        const fd = new FormData(form);
        const data = Object.fromEntries(fd);
        await onSubmit(data, form, fd);
        if (dialog.open && dialog.querySelector('form') === form) dialog.close();
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        err.scrollIntoView({ block: 'nearest' });
      } finally {
        btn.disabled = false;
      }
    });
    form.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-close]')) { dialog.close(); return; }
      const a = ev.target.closest('[data-modal-action]');
      if (a && actions[a.dataset.modalAction]) {
        try { await actions[a.dataset.modalAction](a, form); } catch (e) { err.textContent = e.message; err.hidden = false; }
      }
    });
    if (!dialog.open) dialog.showModal();
    if (onOpen) onOpen(form);
    const first = form.querySelector('.modal-body input:not([type=hidden]):not([type=checkbox]):not([type=radio]), .modal-body textarea, .modal-body select');
    if (first) first.focus();
    return form;
  }

  function confirmBox(title, text, label = 'Bekräfta') {
    return new Promise((resolve) => {
      let done = false;
      modal({
        title,
        body: `<p>${text}</p>`,
        submit: label,
        onSubmit: async () => { done = true; resolve(true); },
      });
      dialog.addEventListener('close', () => { if (!done) resolve(false); }, { once: true });
    });
  }

  const options = (list, selected) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(selected ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('');

  // ---------- Navigering ----------
  const ICON_PATHS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 12h-4a2 2 0 0 0 0 4h4z"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    tasks: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>',
    log: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  };
  const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
  const avClass = (name) => {
    let h = 0;
    for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return `a${h % 6}`;
  };

  const NAV = [
    { id: 'oversikt', label: 'Översikt', icon: 'home', group: 'Företaget' },
    { id: 'ekonomi', label: 'Ekonomi', icon: 'wallet', perm: 'economy.view' },
    { id: 'produkter', label: 'Produkter', icon: 'box', perm: 'products.view' },
    { id: 'team', label: 'Team', icon: 'users' },
    { id: 'kalender', label: 'Kalender', icon: 'calendar', group: 'Planering' },
    { id: 'uppgifter', label: 'Uppgifter', icon: 'tasks' },
    { id: 'logg', label: 'Aktivitetslogg', icon: 'log', perm: 'log.view', group: 'Övrigt' },
    { id: 'installningar', label: 'Inställningar', icon: 'settings' },
  ];
  const navItems = () => NAV.filter((n) => !n.perm || can(n.perm));

  function parseRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    const [page, id] = path.split('/');
    return { page: page || 'oversikt', id: id ? Number(id) : null, query: new URLSearchParams(qs || '') };
  }

  function renderChrome(route) {
    const cn = $('#company-name');
    cn.dataset.initial = (state.me.company.name.trim()[0] || 'P').toUpperCase();
    cn.innerHTML = `<span>${esc(state.me.company.name)}</span>`;
    $('#nav').innerHTML = navItems().map((n) => `
      ${n.group && n.id !== 'oversikt' ? '<div class="nav-sep"></div>' : ''}
      <a href="#/${n.id}" class="${route.page === n.id ? 'active' : ''}">${icon(n.icon)}${n.label}${n.id === 'team' && state.pending ? `<span class="badge">${state.pending}</span>` : ''}</a>`).join('');
    const roleText = state.me.isOwner ? ['VD', ...state.me.roles] : state.me.roles;
    $('#me-box').innerHTML = `<div class="avatar ${avClass(state.me.user.name)}">${esc(initials(state.me.user.name))}</div>
      <div style="min-width:0"><strong>${esc(state.me.user.name)}</strong><span class="r">${esc(roleText.join(', ') || 'Ingen roll ännu')}</span></div>`;
    const bottom = ['oversikt', 'uppgifter', 'kalender', 'team'];
    $('#bottomnav').innerHTML = bottom.map((id) => {
      const n = NAV.find((x) => x.id === id);
      return `<a href="#/${id}" class="${route.page === id ? 'active' : ''}">${icon(n.icon)}${n.label}</a>`;
    }).join('') + `<button type="button" id="bottom-menu">${icon('menu')}Meny</button>`;
    const item = NAV.find((n) => n.id === route.page);
    $('#page-title').textContent = item ? item.label : '';
    document.title = `${item ? item.label : 'Samvo'} - ${state.me.company.name}`;
  }

  function setSidebar(open) {
    $('#sidebar').classList.toggle('open', open);
    $('#scrim').hidden = !open;
  }

  const PAGES = {};

  async function render() {
    const route = parseRoute();
    const item = NAV.find((n) => n.id === route.page);
    if (!item || (item.perm && !can(item.perm))) { location.hash = '#/oversikt'; return; }
    setSidebar(false);
    renderChrome(route);
    state.actions = {};
    state.forms = {};
    try {
      await PAGES[route.page](route);
    } catch (e) {
      view.innerHTML = `<div class="panel"><div class="panel-empty">${esc(e.message)}</div></div>`;
    }
  }

  async function refreshMe() {
    state.me = await api('GET', '/api/me');
    if (state.me.status !== 'active') { location.href = '/konto.html'; }
  }

  // ---------- Notiser ----------
  async function loadNotifs() {
    try {
      const d = await api('GET', '/api/notifications');
      const c = $('#notif-count');
      c.textContent = d.unread;
      c.hidden = !d.unread;
      return d;
    } catch { return null; }
  }

  async function toggleNotifs() {
    const panel = $('#notif-panel');
    if (!panel.hidden) { panel.hidden = true; return; }
    const d = await loadNotifs();
    if (!d) return;
    panel.innerHTML = `<div class="panel-head"><h3>Notiser</h3></div>${d.notifications.length
      ? `<ul class="list">${d.notifications.map((n) => `<li class="${n.read ? '' : 'unread'}" data-link="${esc(n.link)}">${esc(n.text)}<small>${fmtWhen(n.created_at)}</small></li>`).join('')}</ul>`
      : '<div class="panel-empty">Inga notiser ännu.</div>'}`;
    panel.hidden = false;
    if (d.unread) { await api('POST', '/api/notifications/read'); $('#notif-count').hidden = true; }
  }

  // =====================================================================
  // Översikt
  // =====================================================================
  PAGES.oversikt = async () => {
    const d = await api('GET', '/api/dashboard');
    state.pending = d.pendingCount || 0;
    renderChrome(parseRoute());
    const stats = [];
    if (d.economy) stats.push({ k: 'Ekonomi', v: kr(d.economy.balance), d: 'Tillgänglig kassa', href: '#/ekonomi' });
    if (d.products) stats.push({ k: 'Produkter', v: `${d.products.totalStock} st`, d: 'Totalt lagersaldo', href: '#/produkter' });
    stats.push({ k: 'Teamet', v: d.memberCount, d: 'Medlemmar', href: '#/team' });
    stats.push({ k: 'Uppgifter', v: d.openTasks, d: 'Kvar att genomföra', href: '#/uppgifter' });
    const todayText = cap(new Date().toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }));
    const firstName = state.me.user.name.trim().split(/\s+/)[0];

    view.innerHTML = `
      <div class="page-head">
        <div><p style="margin:0 0 8px">${todayText}</p><h2>Hej ${esc(firstName)}.</h2><p>Så här ligger ${esc(d.company.name)} till just nu.</p></div>
      </div>
      ${d.pendingCount ? `<div class="notice amber"><span>${d.pendingCount === 1 ? 'En person väntar' : `${d.pendingCount} personer väntar`} på att bli godkänd.</span><a class="btn small" href="#/team">Visa förfrågningar</a></div>` : ''}
      <div class="stats cols-${stats.length}">
        ${stats.map((s) => `<div class="stat"><div class="k">${s.k}</div><div class="v">${esc(s.v)}</div><div class="d">${s.d}</div></div>`).join('')}
      </div>
      <div class="grid-main">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Kommande aktiviteter</h3><a class="btn ghost small" href="#/kalender">Kalender</a></div>
            ${d.upcoming.length ? `<ul class="list">${d.upcoming.map((e) => `
              <li class="clickable" data-action="event" data-id="${e.id}">
                <div class="who" style="display:flex;gap:12px;align-items:center;min-width:0">
                  ${dateBlock(e.date)}
                  <div class="main-text"><strong>${esc(e.title)}</strong><span>${[e.start_time, e.location, e.all_members ? 'Alla medlemmar' : 'Utvalda medlemmar'].filter(Boolean).map(esc).join(', ')}</span></div>
                </div>
                <span class="tag">${EVENT_KIND[e.kind]}</span>
              </li>`).join('')}</ul>` : '<div class="panel-empty">Inget inbokat. Möten och aktiviteter visas här.</div>'}
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Mina uppgifter</h3><a class="btn ghost small" href="#/uppgifter">Alla uppgifter</a></div>
            ${d.myTasks.length ? `<ul class="list">${d.myTasks.map((t) => `
              <li><div class="main-text"><strong>${esc(t.title)}</strong><span>${t.deadline ? `Deadline ${fmtDate(t.deadline)}` : 'Ingen deadline'}</span></div>${statusTag(t.status)}</li>`).join('')}</ul>`
              : '<div class="panel-empty">Du har inga öppna uppgifter.</div>'}
          </div>
        </div>
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Senaste aktivitet</h3>${can('log.view') ? '<a class="btn ghost small" href="#/logg">Hela loggen</a>' : ''}</div>
            ${d.activity.length ? `<ul class="list feed">${d.activity.map((a) => `<li><strong>${esc(a.user_name || 'Okänd')}</strong> ${esc(lower(a.summary))}<div class="when">${fmtWhen(a.created_at)}</div></li>`).join('')}</ul>`
              : '<div class="panel-empty">Ingen aktivitet ännu.</div>'}
          </div>
          ${d.products ? `<div class="panel">
            <div class="panel-head"><h3>Lågt lager</h3></div>
            ${d.products.lowStock.length ? `<ul class="list">${d.products.lowStock.map((p) => `
              <li class="clickable" data-action="product" data-id="${p.id}"><div class="main-text"><strong>${esc(p.name)}</strong><span>Varning vid ${p.low_stock} st</span></div><span class="tag ${p.stock === 0 ? 'red' : 'amber'}">${p.stock} st kvar</span></li>`).join('')}</ul>`
              : '<div class="panel-empty">Alla produkter har tillräckligt i lager.</div>'}
          </div>` : ''}
        </div>
      </div>`;
    state.actions.event = (el) => { location.hash = `#/kalender?event=${el.dataset.id}`; };
    state.actions.product = (el) => { location.hash = `#/produkter/${el.dataset.id}`; };
  };

  const lower = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : '');
  const dateBlock = (iso) => {
    const d = new Date(`${iso}T12:00:00`);
    return `<div class="date-block"><b>${d.getDate()}</b><i>${d.toLocaleDateString('sv-SE', { month: 'short' }).replace('.', '')}</i></div>`;
  };
  const statusTag = (s) => `<span class="tag ${s === 'done' ? 'green' : s === 'doing' ? 'ink' : ''}">${STATUS[s]}</span>`;

  // =====================================================================
  // Ekonomi
  // =====================================================================
  PAGES.ekonomi = async () => {
    const d = await api('GET', '/api/economy');
    const edit = can('economy.edit');
    const maxCat = Math.max(1, ...d.byCategory.map((c) => c.total));
    const catList = (kind) => {
      const rows = d.byCategory.filter((c) => c.kind === kind);
      if (!rows.length) return '<div class="panel-empty">Inga transaktioner ännu.</div>';
      return `<div class="panel-body">${rows.map((c) => `
        <div style="margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;font-size:14px"><span>${esc(c.category)} <span class="muted small">(${c.n})</span></span><span class="num">${kr(c.total)}</span></div>
          <div class="bar ${kind === 'income' ? 'green' : 'red'}"><i style="width:${Math.max(2, Math.round((c.total / maxCat) * 100))}%"></i></div>
        </div>`).join('')}</div>`;
    };

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Ekonomi</h2><p>Företagets gemensamma kassa.</p></div>
        <div class="actions">
          <button class="btn secondary" data-action="reconcile">Stäm av kassan</button>
          ${edit ? '<button class="btn secondary" data-action="add" data-kind="expense">Ny utgift</button><button class="btn" data-action="add" data-kind="income">Ny inkomst</button>' : ''}
        </div>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">Kassa</div><div class="v">${kr(d.balance)}</div><div class="d">Nuvarande saldo</div></div>
        <div class="stat"><div class="k">Inkomster</div><div class="v pos">${kr(d.income)}</div><div class="d">Denna månad ${kr(d.month.income)}</div></div>
        <div class="stat"><div class="k">Utgifter</div><div class="v neg">${kr(d.expense)}</div><div class="d">Denna månad ${kr(d.month.expense)}</div></div>
        <div class="stat"><div class="k">${d.result >= 0 ? 'Vinst' : 'Förlust'}</div><div class="v ${d.result >= 0 ? 'pos' : 'neg'}">${kr(d.result)}</div><div class="d">Intäkter minus kostnader</div></div>
      </div>
      <div class="notice muted-note"><span>Samvo är ett internt uppföljningssystem, inte ett bokföringsprogram. Stäm av kassan mot företagets riktiga pengar regelbundet. Insatskapital och ingående saldo räknas in i kassan men inte i resultatet.</span></div>
      <div class="grid2">
        <div class="panel"><div class="panel-head"><h3>Inkomster per kategori</h3></div>${catList('income')}</div>
        <div class="panel"><div class="panel-head"><h3>Utgifter per kategori</h3></div>${catList('expense')}</div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Transaktionsregister</h3>
          <div class="filters">${[['all', 'Alla'], ['income', 'Inkomster'], ['expense', 'Utgifter']].map(([v, l]) => `<button data-action="filter" data-v="${v}" class="${state.txFilter === v ? 'active' : ''}">${l}</button>`).join('')}</div>
        </div>
        <div id="tx-table"></div>
      </div>`;

    const renderTable = () => {
      const rows = d.transactions.filter((t) => state.txFilter === 'all' || t.kind === state.txFilter);
      $('#tx-table').innerHTML = rows.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>Datum</th><th>Händelse</th><th>Kategori</th><th class="hide-mobile">Registrerad av</th><th class="right">Belopp</th>${edit ? '<th></th>' : ''}</tr></thead>
        <tbody>${rows.map((t) => `<tr>
          <td class="num">${fmtDate(t.date)}</td>
          <td>${esc(t.description || (t.kind === 'income' ? 'Inkomst' : 'Utgift'))}${t.sale_id ? ' <span class="tag">Försäljning</span>' : ''}</td>
          <td>${esc(t.category)}</td>
          <td class="hide-mobile"><span>${esc(t.created_by_name || '')}</span><div class="small muted">${fmtWhen(t.created_at)}</div></td>
          <td class="right num ${t.kind === 'income' ? 'pos' : 'neg'}">${t.kind === 'income' ? '+' : '−'}${kr(t.amount)}</td>
          ${edit ? `<td class="actions"><button class="btn ghost small" data-action="remove" data-id="${t.id}">Ta bort</button></td>` : ''}
        </tr>`).join('')}</tbody></table></div>` : '<div class="panel-empty">Inga transaktioner att visa.</div>';
    };
    renderTable();

    state.actions.filter = (el) => {
      state.txFilter = el.dataset.v;
      view.querySelectorAll('[data-action=filter]').forEach((b) => b.classList.toggle('active', b === el));
      renderTable();
    };
    state.actions.add = (el) => {
      const kind = el.dataset.kind;
      modal({
        title: kind === 'income' ? 'Ny inkomst' : 'Ny utgift',
        body: `
          <div class="row">
            <label class="field"><span>Belopp (kr)</span><input type="number" name="amount" min="0.01" step="0.01" inputmode="decimal" required></label>
            <label class="field"><span>Datum</span><input type="date" name="date" value="${today()}" required></label>
          </div>
          <label class="field"><span>Kategori</span><select name="category">${options(state.meta.categories[kind].map((c) => [c, c]))}</select></label>
          <label class="field"><span>Beskrivning</span><input type="text" name="description" maxlength="200" placeholder="${kind === 'income' ? 'Försäljning på julmarknaden' : 'Pärlor och tråd'}"></label>`,
        submit: 'Registrera',
        onSubmit: async (f) => {
          await api('POST', '/api/transactions', { ...f, kind });
          toast(kind === 'income' ? 'Inkomsten är registrerad.' : 'Utgiften är registrerad.');
          render();
        },
      });
    };
    state.actions.remove = async (el) => {
      const t = d.transactions.find((x) => x.id === Number(el.dataset.id));
      if (!(await confirmBox('Ta bort transaktion', `Ta bort ${t.kind === 'income' ? 'inkomsten' : 'utgiften'} på ${kr(t.amount)} (${esc(t.category)})? Det tidigare värdet sparas i aktivitetsloggen.`, 'Ta bort'))) return;
      await api('DELETE', `/api/transactions/${t.id}`);
      toast('Transaktionen är borttagen.');
      render();
    };
    state.actions.reconcile = () => {
      modal({
        title: 'Stäm av kassan',
        body: `
          <p class="form-note">Räkna de pengar företaget faktiskt har (kontanter, konto, Swish) och jämför med Samvo.</p>
          <div class="kv" style="border:1px solid var(--line);margin-bottom:14px"><div>Kassa enligt Samvo</div><div class="num">${kr(d.balance)}</div></div>
          <label class="field"><span>Faktiskt saldo (kr)</span><input type="number" name="actual" step="0.01" inputmode="decimal"></label>
          <div id="rec-result" class="form-note"></div>`,
        onOpen: (form) => {
          form.actual.addEventListener('input', () => {
            const v = Math.round(Number(String(form.actual.value).replace(',', '.')) * 100);
            const out = $('#rec-result');
            if (!form.actual.value || Number.isNaN(v)) { out.textContent = ''; return; }
            const diff = v - d.balance;
            out.innerHTML = diff === 0 ? '<span class="pos">Kassan stämmer.</span>'
              : `<span class="neg">Skillnad ${diff > 0 ? '+' : '−'}${kr(Math.abs(diff))}.</span> ${diff > 0 ? 'Det finns mer pengar än registrerat. Saknas en inkomst?' : 'Det finns mindre pengar än registrerat. Saknas en utgift?'}`;
          });
        },
      });
    };
  };

  // =====================================================================
  // Produkter
  // =====================================================================
  function productForm(p) {
    return `
      <div class="row">
        <label class="field"><span>Produktnamn</span><input type="text" name="name" maxlength="100" value="${esc(p?.name)}" required></label>
        <label class="field"><span>Artikelnummer</span><input type="text" name="sku" maxlength="40" value="${esc(p?.sku)}" placeholder="ARM001"></label>
      </div>
      <div class="row">
        <label class="field"><span>Inköpspris per st (kr)</span><input type="number" name="cost" min="0" step="0.01" value="${p ? krIn(p.cost) : ''}"></label>
        <label class="field"><span>Försäljningspris per st (kr)</span><input type="number" name="price" min="0" step="0.01" value="${p ? krIn(p.price) : ''}"></label>
      </div>
      <div class="row">
        ${p ? '' : '<label class="field"><span>Antal i lager</span><input type="number" name="stock" min="0" step="1" value="0"></label>'}
        <label class="field"><span>Varna när lagret är högst (st)</span><input type="number" name="low_stock" min="0" step="1" value="${p ? p.low_stock : 5}"></label>
      </div>
      <label class="field"><span>Beskrivning</span><textarea name="description" maxlength="1000">${esc(p?.description)}</textarea></label>`;
  }

  function saleModal(products, preselect) {
    const available = products.filter((p) => p.stock > 0 || p.id === preselect);
    if (!available.length) { toast('Det finns inga produkter i lager att sälja.', true); return; }
    const ecoEdit = can('economy.edit');
    modal({
      title: 'Registrera försäljning',
      body: `
        <label class="field"><span>Produkt</span><select name="productId">${options(available.map((p) => [p.id, `${p.name} (${p.stock} st i lager, ${kr(p.price)})`]), preselect)}</select></label>
        <div class="row">
          <label class="field"><span>Antal</span><input type="number" name="qty" min="1" step="1" value="1" required></label>
          <label class="field"><span>Styckpris (kr)</span><input type="number" name="unitPrice" min="0" step="0.01"></label>
        </div>
        <div class="row">
          <label class="field"><span>Mottagen betalning (kr)</span><input type="number" name="received" min="0" step="0.01"><small>Det som faktiskt betalades.</small></label>
          <label class="field"><span>Betalsätt</span><select name="method">${options(state.meta.paymentMethods.map((m) => [m, m]))}</select></label>
        </div>
        <label class="field"><span>Datum</span><input type="date" name="date" value="${today()}"></label>
        ${ecoEdit ? '<label class="check"><input type="checkbox" name="toEconomy" checked> <span>Registrera betalningen som inkomst i ekonomin</span></label>'
          : '<p class="form-note">Lagret uppdateras. Ekonomiansvarig lägger in betalningen i ekonomin.</p>'}
        <p class="form-note" id="sale-sum"></p>`,
      submit: 'Registrera försäljning',
      onOpen: (form) => {
        const upd = () => {
          const p = products.find((x) => x.id === Number(form.productId.value));
          if (!p) return;
          form.unitPrice.placeholder = krIn(p.price);
          const unit = form.unitPrice.value === '' ? p.price : Math.round(Number(form.unitPrice.value) * 100);
          const total = unit * (Number(form.qty.value) || 0);
          form.received.placeholder = krIn(total);
          $('#sale-sum').textContent = `Summa ${kr(total)}. Lagret minskar från ${p.stock} till ${Math.max(0, p.stock - (Number(form.qty.value) || 0))} st.`;
        };
        form.addEventListener('input', upd);
        upd();
      },
      onSubmit: async (f, form) => {
        await api('POST', '/api/sales', {
          productId: Number(f.productId), qty: Number(f.qty), unitPrice: f.unitPrice, received: f.received,
          method: f.method, date: f.date, toEconomy: ecoEdit && form.toEconomy.checked,
        });
        toast('Försäljningen är registrerad.');
        render();
      },
    });
  }

  function stockModal(p) {
    modal({
      title: `Ändra lager: ${p.name}`,
      body: `
        <p class="form-note">Just nu ${p.stock} st i lager.</p>
        <div class="row">
          <label class="field"><span>Orsak</span><select name="reason">${options(state.meta.stockReasons.map((r) => [r, r]))}</select></label>
          <label class="field"><span>Ändring (st)</span><input type="number" name="change" step="1" required><small>Positivt tal ökar, negativt minskar.</small></label>
        </div>
        <label class="field"><span>Kommentar</span><input type="text" name="note" maxlength="200" placeholder="Leverans från grossist"></label>`,
      submit: 'Spara',
      onSubmit: async (f) => {
        await api('POST', `/api/products/${p.id}/stock`, { ...f, change: Number(f.change) });
        toast('Lagret är uppdaterat.');
        render();
      },
    });
  }

  PAGES.produkter = async (route) => {
    if (route.id) return productDetail(route.id);
    const d = await api('GET', '/api/products');
    const ps = d.products;
    const totalStock = ps.reduce((s, p) => s + p.stock, 0);
    const totalSold = ps.reduce((s, p) => s + p.sold, 0);
    const low = ps.filter((p) => p.stock <= p.low_stock);
    const best = [...ps].filter((p) => p.sold > 0).sort((a, b) => b.sold - a.sold).slice(0, 5);
    const maxSold = Math.max(1, ...best.map((p) => p.sold));

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Produkter</h2><p>Lager och försäljning.</p></div>
        <div class="actions">
          ${can('sales.register') && ps.length ? '<button class="btn secondary" data-action="sale">Registrera försäljning</button>' : ''}
          ${can('products.edit') ? '<button class="btn" data-action="new">Ny produkt</button>' : ''}
        </div>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">Produkter</div><div class="v">${ps.length}</div><div class="d">I sortimentet</div></div>
        <div class="stat"><div class="k">Lagersaldo</div><div class="v">${totalStock} st</div><div class="d">Totalt i lager</div></div>
        <div class="stat"><div class="k">Sålda</div><div class="v">${totalSold} st</div><div class="d">Totalt</div></div>
        <div class="stat"><div class="k">Lågt lager</div><div class="v ${low.length ? 'neg' : ''}">${low.length}</div><div class="d">Produkter att fylla på</div></div>
      </div>
      <div class="grid-main">
        <div class="panel">
          <div class="panel-head"><h3>Alla produkter</h3></div>
          ${ps.length ? `<div class="table-wrap"><table class="data">
            <thead><tr><th>Produkt</th><th class="hide-mobile">Art.nr</th><th class="right">Pris</th><th class="right">I lager</th><th class="right">Sålda</th></tr></thead>
            <tbody>${ps.map((p) => `<tr class="clickable" data-action="open" data-id="${p.id}">
              <td>${esc(p.name)}</td>
              <td class="hide-mobile muted">${esc(p.sku)}</td>
              <td class="right num">${kr(p.price)}</td>
              <td class="right num">${p.stock <= p.low_stock ? `<span class="tag ${p.stock === 0 ? 'red' : 'amber'}">${p.stock} st</span>` : `${p.stock} st`}</td>
              <td class="right num">${p.sold} st</td>
            </tr>`).join('')}</tbody></table></div>`
            : `<div class="panel-empty">Inga produkter ännu.${can('products.edit') ? ' Lägg till den första med Ny produkt.' : ''}</div>`}
        </div>
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Säljer bäst</h3></div>
            ${best.length ? `<div class="panel-body">${best.map((p) => `
              <div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;font-size:14px"><span>${esc(p.name)}</span><span class="num">${p.sold} st</span></div>
              <div class="bar"><i style="width:${Math.round((p.sold / maxSold) * 100)}%"></i></div></div>`).join('')}</div>`
              : '<div class="panel-empty">Ingen försäljning ännu.</div>'}
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Senaste försäljningar</h3></div>
            ${d.sales.length ? `<ul class="list">${d.sales.slice(0, 8).map((s) => `
              <li><div class="main-text"><strong>${s.qty} st ${esc(s.product_name)}</strong><span>${esc(s.created_by_name || '')}, ${fmtDate(s.date)}, ${esc(s.method)}</span></div><span class="num">${kr(s.total)}</span></li>`).join('')}</ul>`
              : '<div class="panel-empty">Ingen försäljning ännu.</div>'}
          </div>
        </div>
      </div>`;

    state.actions.open = (el) => { location.hash = `#/produkter/${el.dataset.id}`; };
    state.actions.sale = () => saleModal(ps);
    state.actions.new = () => modal({
      title: 'Ny produkt',
      body: productForm(null),
      submit: 'Lägg till',
      onSubmit: async (f) => {
        const r = await api('POST', '/api/products', f);
        toast('Produkten är tillagd.');
        location.hash = `#/produkter/${r.id}`;
      },
    });
  };

  async function productDetail(id) {
    const d = await api('GET', `/api/products/${id}`);
    const p = d.product;
    const margin = p.price - p.cost;
    view.innerHTML = `
      <div class="page-head">
        <div><p><a href="#/produkter">Produkter</a></p><h2>${esc(p.name)}</h2></div>
        <div class="actions">
          ${can('products.delete') ? '<button class="btn danger" data-action="delete">Ta bort</button>' : ''}
          ${can('products.edit') ? '<button class="btn secondary" data-action="edit">Ändra</button><button class="btn secondary" data-action="stock">Ändra lager</button>' : ''}
          ${can('sales.register') && p.stock > 0 ? '<button class="btn" data-action="sale">Registrera försäljning</button>' : ''}
        </div>
      </div>
      ${p.stock <= p.low_stock ? `<div class="notice amber"><span>${p.stock === 0 ? 'Produkten är slut i lager.' : `Lagret börjar ta slut: ${p.stock} st kvar.`}</span></div>` : ''}
      <div class="grid-main">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Produktinformation</h3></div>
            <div class="kv">
              <div>Produktnamn</div><div>${esc(p.name)}</div>
              <div>Artikelnummer</div><div>${esc(p.sku) || '<span class="muted">Saknas</span>'}</div>
              <div>Inköpspris</div><div class="num">${kr(p.cost)}</div>
              <div>Försäljningspris</div><div class="num">${kr(p.price)}</div>
              <div>Marginal per st</div><div class="num ${margin >= 0 ? 'pos' : 'neg'}">${kr(margin)}${p.price ? ` (${Math.round((margin / p.price) * 100)} %)` : ''}</div>
              <div>Totalt inlevererat</div><div class="num">${p.stock + p.sold} st</div>
              <div>Sålda produkter</div><div class="num">${p.sold} st</div>
              <div>Kvar i lager</div><div class="num"><strong>${p.stock} st</strong></div>
              <div>Varningsnivå</div><div class="num">${p.low_stock} st</div>
              ${p.description ? `<div>Beskrivning</div><div class="pre">${esc(p.description)}</div>` : ''}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Försäljning</h3></div>
            ${d.sales.length ? `<div class="table-wrap"><table class="data">
              <thead><tr><th>Datum</th><th class="right">Antal</th><th class="right">Summa</th><th class="right">Betalt</th><th class="hide-mobile">Betalsätt</th><th class="hide-mobile">Av</th></tr></thead>
              <tbody>${d.sales.map((s) => `<tr><td class="num">${fmtDate(s.date)}</td><td class="right num">${s.qty} st</td><td class="right num">${kr(s.total)}</td>
                <td class="right num">${kr(s.received)}${s.transaction_id ? '' : ' <span class="tag" title="Inte registrerad i ekonomin">Ej i ekonomin</span>'}</td>
                <td class="hide-mobile">${esc(s.method)}</td><td class="hide-mobile">${esc(s.created_by_name || '')}</td></tr>`).join('')}</tbody></table></div>`
              : '<div class="panel-empty">Ingen försäljning ännu.</div>'}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Historik</h3></div>
          ${d.history.length ? `<ul class="list feed">${d.history.map((h) => `<li>${esc(h.summary)}${diffHtml(h.old_value, h.new_value)}<div class="when">${esc(h.user_name || '')}, ${fmtWhen(h.created_at)}</div></li>`).join('')}</ul>`
            : '<div class="panel-empty">Ingen historik ännu.</div>'}
        </div>
      </div>`;

    state.actions.sale = async () => {
      const all = await api('GET', '/api/products');
      saleModal(all.products, p.id);
    };
    state.actions.stock = () => stockModal(p);
    state.actions.edit = () => modal({
      title: 'Ändra produkt',
      body: productForm(p),
      onSubmit: async (f) => {
        await api('PUT', `/api/products/${p.id}`, f);
        toast('Produkten är sparad.');
        render();
      },
    });
    state.actions.delete = async () => {
      if (!(await confirmBox('Ta bort produkt', `Ta bort ${esc(p.name)}? Försäljningshistoriken och ekonomin påverkas inte.`, 'Ta bort'))) return;
      await api('DELETE', `/api/products/${p.id}`);
      toast('Produkten är borttagen.');
      location.hash = '#/produkter';
    };
  }

  // Visar tidigare och nya värden från aktivitetsloggen.
  function diffHtml(oldRaw, newRaw) {
    const parse = (r) => { try { return r == null ? null : JSON.parse(r); } catch { return null; } };
    const o = parse(oldRaw);
    const n = parse(newRaw);
    if (o == null && n == null) return '';
    const show = (v) => (Array.isArray(v) ? v.join(', ') || 'inga' : typeof v === 'object' && v !== null ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', ') : String(v));
    if ((o && typeof o === 'object' && !Array.isArray(o)) || (n && typeof n === 'object' && !Array.isArray(n))) {
      const oo = o && typeof o === 'object' && !Array.isArray(o) ? o : {};
      const nn = n && typeof n === 'object' && !Array.isArray(n) ? n : {};
      const keys = [...new Set([...Object.keys(oo), ...Object.keys(nn)])];
      const changed = o && n ? keys.filter((k) => JSON.stringify(oo[k]) !== JSON.stringify(nn[k])) : keys;
      if (!changed.length) return '';
      return `<div class="diff">${changed.map((k) => {
        if (o && n) return `${esc(k)}: ${esc(oo[k] === undefined ? '-' : show(oo[k]))} → <b>${esc(nn[k] === undefined ? '-' : show(nn[k]))}</b>`;
        if (o) return `${esc(k)}: ${esc(show(oo[k]))}`;
        return `${esc(k)}: <b>${esc(show(nn[k]))}</b>`;
      }).join('<br>')}</div>`;
    }
    if (o != null && n != null) return `<div class="diff">${esc(show(o))} → <b>${esc(show(n))}</b></div>`;
    return `<div class="diff">${o != null ? `Tidigare: ${esc(show(o))}` : `<b>${esc(show(n))}</b>`}</div>`;
  }

  // =====================================================================
  // Team
  // =====================================================================
  async function loadMembers() {
    const d = await api('GET', '/api/members');
    state.members = d.members.filter((m) => m.status === 'active');
    return d.members;
  }

  function roleChecks(roles, selected, name = 'roleIds') {
    return roles.map((r) => {
      const blocked = !state.me.isOwner && r.permissions.some((p) => !state.me.permissions.includes(p)) && !selected.includes(r.id);
      return `<label class="check"><input type="checkbox" name="${name}" value="${r.id}"${selected.includes(r.id) ? ' checked' : ''}${blocked ? ' disabled' : ''}>
        <span><strong>${esc(r.name)}</strong><br><span class="small muted">${esc(r.description)}${blocked ? ' Du kan inte dela ut den här rollen eftersom den har behörigheter som du saknar.' : ''}</span></span></label>`;
    }).join('');
  }

  function permChecks(selected) {
    const groups = [...new Set(state.meta.permissions.map((p) => p.group))];
    return groups.map((g) => `<div style="margin-bottom:10px"><div class="small muted" style="font-weight:600;text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">${g}</div>
      ${state.meta.permissions.filter((p) => p.group === g).map((p) => {
        const blocked = !can(p.key);
        return `<label class="check"><input type="checkbox" name="permissions" value="${p.key}"${selected.includes(p.key) ? ' checked' : ''}${blocked ? ' disabled' : ''}><span>${esc(p.label)}</span></label>`;
      }).join('')}</div>`).join('');
  }

  PAGES.team = async (route) => {
    if (route.id) return memberPermissions(route.id);
    const [all, r, c] = await Promise.all([loadMembers(), api('GET', '/api/roles'), api('GET', '/api/company')]);
    const roles = r.roles;
    const pending = all.filter((m) => m.status === 'pending');
    const active = all.filter((m) => m.status === 'active');
    state.pending = pending.length;
    renderChrome(route);

    const memberButtons = (m) => {
      const b = [];
      const self = m.id === state.me.user.id;
      if (can('roles.assign') && (!m.isOwner || state.me.isOwner) && (!self || state.me.isOwner)) b.push(`<button class="btn secondary small" data-action="roles" data-id="${m.id}">Roller</button>`);
      if (can('permissions.manage') && !m.isOwner && !self) b.push(`<a class="btn secondary small" href="#/team/${m.id}">Behörigheter</a>`);
      if (can('members.manage') && !m.isOwner && !self) {
        b.push(`<button class="btn secondary small" data-action="reset" data-id="${m.id}">Lösenordskod</button>`);
        b.push(`<button class="btn danger small" data-action="remove" data-id="${m.id}">Ta bort</button>`);
      }
      return b.join(' ');
    };

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Team</h2><p>${active.length} ${active.length === 1 ? 'medlem' : 'medlemmar'}. VD: ${esc(c.owner.name)}.</p></div>
        ${can('roles.edit') ? '<div class="actions"><button class="btn secondary" data-action="newRole">Ny roll</button></div>' : ''}
      </div>
      ${c.inviteCode ? `<div class="notice"><span>Inbjudningskod: <span class="code">${esc(c.inviteCode)}</span> <span class="muted small">Nya medlemmar skriver in koden och godkänns sedan här.</span></span>
        <button class="btn secondary small" data-action="copy" data-code="${esc(c.inviteCode)}">Kopiera</button></div>` : ''}
      ${pending.length ? `<div class="panel">
        <div class="panel-head"><h3>Väntar på godkännande</h3><span class="badge">${pending.length}</span></div>
        <ul class="list">${pending.map((m) => `<li class="member-row">
          <div class="who"><div class="avatar ${avClass(m.name)}">${esc(initials(m.name))}</div><div class="main-text"><strong>${esc(m.name)}</strong><span>${esc(m.email)}, ansökte ${fmtWhen(m.created_at)}</span></div></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="btn danger small" data-action="reject" data-id="${m.id}">Neka</button><button class="btn small" data-action="approve" data-id="${m.id}">Godkänn</button></div>
        </li>`).join('')}</ul></div>` : ''}
      <div class="panel">
        <div class="panel-head"><h3>Medlemmar</h3></div>
        <ul class="list">${active.map((m) => `<li class="member-row" style="flex-wrap:wrap">
          <div class="who"><div class="avatar ${avClass(m.name)}">${esc(initials(m.name))}</div>
            <div class="main-text"><strong>${esc(m.name)}${m.id === state.me.user.id ? ' <span class="muted small">(du)</span>' : ''}</strong><span>${esc(m.email)}</span>
              <div class="chips" style="margin-top:6px">${m.isOwner ? '<span class="tag ink">VD</span>' : ''}${m.roles.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}${!m.isOwner && !m.roles.length ? '<span class="tag amber">Ingen roll</span>' : ''}</div>
            </div></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${memberButtons(m)}</div>
        </li>`).join('')}</ul>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Roller</h3><span class="muted small">En medlem kan ha flera roller. Behörigheterna läggs ihop.</span></div>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>Roll</th><th>Behörigheter</th><th class="right">Medlemmar</th>${can('roles.edit') ? '<th></th>' : ''}</tr></thead>
          <tbody>
            <tr><td><strong>VD</strong><div class="small muted">Företagets ägare. Kan inte ändras.</div></td><td>Full behörighet</td><td class="right">1</td>${can('roles.edit') ? '<td></td>' : ''}</tr>
            ${roles.map((x) => `<tr>
              <td><strong>${esc(x.name)}</strong><div class="small muted">${esc(x.description)}</div></td>
              <td class="small">${x.permissions.length ? x.permissions.map((k) => esc((state.meta.permissions.find((p) => p.key === k) || {}).label || k)).join(', ') : '<span class="muted">Bara grundläggande åtkomst</span>'}</td>
              <td class="right num">${x.member_count}</td>
              ${can('roles.edit') ? `<td class="actions"><button class="btn ghost small" data-action="editRole" data-id="${x.id}">Ändra</button><button class="btn ghost small" data-action="deleteRole" data-id="${x.id}">Ta bort</button></td>` : ''}
            </tr>`).join('')}
          </tbody></table></div>
        <div class="panel-body small muted">Alla medlemmar kan alltid se teamet, kalendern och uppgifterna, och ändra status på sina egna uppgifter.</div>
      </div>`;

    const find = (id) => all.find((m) => m.id === Number(id));
    state.actions.copy = async (el) => {
      try { await navigator.clipboard.writeText(el.dataset.code); toast('Koden är kopierad.'); } catch { toast('Kunde inte kopiera. Markera koden och kopiera den.', true); }
    };
    state.actions.approve = (el) => {
      const m = find(el.dataset.id);
      modal({
        title: `Godkänn ${m.name}`,
        body: can('roles.assign') ? `<p class="form-note">Välj en eller flera roller. Du kan ändra dem senare.</p>${roleChecks(roles, [])}` : '<p class="form-note">Personen blir medlem utan roll. Någon med behörighet att tilldela roller kan ge roller senare.</p>',
        submit: 'Godkänn',
        onSubmit: async (f, form, fd) => {
          await api('POST', `/api/members/${m.id}/approve`, { roleIds: fd.getAll('roleIds').map(Number) });
          toast(`${m.name} är nu medlem.`);
          render();
        },
      });
    };
    state.actions.reject = async (el) => {
      const m = find(el.dataset.id);
      if (!(await confirmBox('Neka förfrågan', `Neka ${esc(m.name)} att gå med i företaget?`, 'Neka'))) return;
      await api('DELETE', `/api/members/${m.id}`);
      toast('Förfrågan är nekad.');
      render();
    };
    state.actions.roles = (el) => {
      const m = find(el.dataset.id);
      modal({
        title: `Roller för ${m.name}`,
        body: roleChecks(roles, m.roleIds),
        onSubmit: async (f, form, fd) => {
          await api('PUT', `/api/members/${m.id}/roles`, { roleIds: fd.getAll('roleIds').map(Number) });
          toast('Rollerna är sparade.');
          await refreshMe();
          render();
        },
      });
    };
    state.actions.reset = async (el) => {
      const m = find(el.dataset.id);
      if (!(await confirmBox('Återställ lösenord', `Skapa en återställningskod för ${esc(m.name)}? Ge koden direkt till personen. Den gäller i 24 timmar.`, 'Skapa kod'))) return;
      const r2 = await api('POST', `/api/members/${m.id}/reset-code`);
      modal({
        title: 'Återställningskod',
        body: `<p class="form-note">Ge koden till ${esc(m.name)}. Hen väljer Glömt lösenordet på inloggningssidan.</p>
          <div class="code-box"><span class="code">${esc(r2.code)}</span><span class="small muted">Gäller till ${new Date(r2.expiresAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}</span></div>`,
      });
    };
    state.actions.remove = async (el) => {
      const m = find(el.dataset.id);
      if (!(await confirmBox('Ta bort medlem', `Ta bort ${esc(m.name)} från företaget? Personen förlorar direkt åtkomst. Öppna uppgifter blir utan ansvarig.`, 'Ta bort'))) return;
      await api('DELETE', `/api/members/${m.id}`);
      toast(`${m.name} är borttagen.`);
      render();
    };
    const roleModal = (role) => modal({
      title: role ? `Ändra rollen ${role.name}` : 'Ny roll',
      body: `
        <label class="field"><span>Namn</span><input type="text" name="name" maxlength="60" value="${esc(role?.name)}" required></label>
        <label class="field"><span>Beskrivning</span><input type="text" name="description" maxlength="300" value="${esc(role?.description)}"></label>
        <p class="form-note">Behörigheter${state.me.isOwner ? '' : '. Du kan bara välja sådant som du själv har behörighet till'}.</p>
        ${permChecks(role ? role.permissions : [])}`,
      onSubmit: async (f, form, fd) => {
        const body = { name: f.name, description: f.description, permissions: fd.getAll('permissions') };
        if (role) {
          // Behåll behörigheter som är låsta för den som ändrar.
          for (const k of role.permissions) if (!can(k) && !body.permissions.includes(k)) body.permissions.push(k);
          await api('PUT', `/api/roles/${role.id}`, body);
        } else await api('POST', '/api/roles', body);
        toast('Rollen är sparad.');
        await refreshMe();
        render();
      },
    });
    state.actions.newRole = () => roleModal(null);
    state.actions.editRole = (el) => roleModal(roles.find((x) => x.id === Number(el.dataset.id)));
    state.actions.deleteRole = async (el) => {
      const role = roles.find((x) => x.id === Number(el.dataset.id));
      if (!(await confirmBox('Ta bort roll', `Ta bort rollen ${esc(role.name)}? ${role.member_count ? `${role.member_count} ${role.member_count === 1 ? 'medlem' : 'medlemmar'} förlorar behörigheterna från rollen.` : ''}`, 'Ta bort'))) return;
      await api('DELETE', `/api/roles/${role.id}`);
      toast('Rollen är borttagen.');
      await refreshMe();
      render();
    };
  };

  async function memberPermissions(id) {
    const d = await api('GET', `/api/members/${id}`);
    const m = d.member;
    const self = m.id === state.me.user.id;
    const editable = can('permissions.manage') && !m.isOwner && !self;
    const fromRoles = new Set(d.fromRoles);
    const overrides = { ...d.overrides };
    const groups = [...new Set(state.meta.permissions.map((p) => p.group))];

    const result = (key) => (overrides[key] === 'grant' ? true : overrides[key] === 'deny' ? false : fromRoles.has(key));

    view.innerHTML = `
      <div class="page-head">
        <div><p><a href="#/team">Team</a></p><h2>Behörigheter för ${esc(m.name)}</h2><p>Roller: ${esc(d.roles.join(', ') || 'inga')}</p></div>
        ${editable ? '<div class="actions"><button class="btn" data-action="save">Spara behörigheter</button></div>' : ''}
      </div>
      ${m.isOwner ? '<div class="notice"><span>VD har alltid full behörighet.</span></div>' : ''}
      ${self && !m.isOwner ? '<div class="notice muted-note"><span>Du kan inte ändra dina egna behörigheter.</span></div>' : ''}
      <div class="notice muted-note"><span>Ärv från roller betyder att rollerna bestämmer. Tillåt och Neka gäller bara den här personen och går före rollerna.</span></div>
      <div class="panel"><div class="table-wrap"><table class="data perm-table">
        <thead><tr><th>Behörighet</th><th>Från roller</th><th>Individuellt</th><th>Resultat</th></tr></thead>
        <tbody>${groups.map((g) => `<tr class="perm-group"><td colspan="4">${g}</td></tr>${state.meta.permissions.filter((p) => p.group === g).map((p) => {
          const locked = !editable || !can(p.key);
          return `<tr>
            <td>${esc(p.label)}</td>
            <td>${fromRoles.has(p.key) ? 'Ja' : '<span class="muted">Nej</span>'}</td>
            <td><select data-perm="${p.key}"${locked ? ' disabled' : ''}>${options([['inherit', 'Ärv från roller'], ['grant', 'Tillåt'], ['deny', 'Neka']], overrides[p.key] || 'inherit')}</select></td>
            <td data-result="${p.key}">${m.isOwner || result(p.key) ? '<span class="tag green">Har</span>' : '<span class="tag">Har inte</span>'}</td>
          </tr>`;
        }).join('')}`).join('')}</tbody></table></div></div>`;

    view.querySelectorAll('select[data-perm]').forEach((s) => s.addEventListener('change', () => {
      const k = s.dataset.perm;
      if (s.value === 'inherit') delete overrides[k]; else overrides[k] = s.value;
      view.querySelector(`[data-result="${k}"]`).innerHTML = result(k) ? '<span class="tag green">Har</span>' : '<span class="tag">Har inte</span>';
    }));
    state.actions.save = async () => {
      await api('PUT', `/api/members/${m.id}/overrides`, { overrides });
      toast('Behörigheterna är sparade.');
      render();
    };
  }

  // =====================================================================
  // Kalender
  // =====================================================================
  function eventForm(e) {
    const att = e ? e.attendees : [];
    const all = !e || e.all_members;
    return `
      <label class="field"><span>Rubrik</span><input type="text" name="title" maxlength="120" value="${esc(e?.title)}" placeholder="UF-möte" required></label>
      <div class="row">
        <label class="field"><span>Typ</span><select name="kind">${options(Object.entries(EVENT_KIND), e?.kind || 'meeting')}</select></label>
        <label class="field"><span>Datum</span><input type="date" name="date" value="${esc(e?.date || state.newEventDate || today())}" required></label>
      </div>
      <div class="row">
        <label class="field"><span>Starttid</span><input type="time" name="start_time" value="${esc(e?.start_time || '')}"></label>
        <label class="field"><span>Sluttid</span><input type="time" name="end_time" value="${esc(e?.end_time || '')}"></label>
      </div>
      <label class="field"><span>Plats</span><input type="text" name="location" maxlength="120" value="${esc(e?.location)}" placeholder="Skolans grupprum"></label>
      <label class="field"><span>Agenda</span><textarea name="agenda" maxlength="4000" placeholder="1. Försäljning sedan förra mötet&#10;2. Julmarknaden">${esc(e?.agenda)}</textarea></label>
      ${e ? `<label class="field"><span>Anteckningar</span><textarea name="notes" maxlength="10000">${esc(e.notes)}</textarea></label>` : ''}
      <div class="field"><span style="display:block;font-size:13px;font-weight:500;margin-bottom:6px">Deltagare</span>
        <label class="check"><input type="radio" name="who" value="all"${all ? ' checked' : ''}> <span>Alla medlemmar</span></label>
        <label class="check"><input type="radio" name="who" value="some"${all ? '' : ' checked'}> <span>Utvalda medlemmar</span></label>
        <div id="att-list" style="padding-left:24px;margin-top:6px"${all ? ' hidden' : ''}>
          ${state.members.map((m) => `<label class="check"><input type="checkbox" name="attendees" value="${m.id}"${att.includes(m.id) ? ' checked' : ''}> <span>${esc(m.name)}</span></label>`).join('')}
        </div>
      </div>`;
  }

  const eventFormOpen = (form) => {
    form.querySelectorAll('input[name=who]').forEach((r) => r.addEventListener('change', () => { $('#att-list').hidden = form.who.value === 'all'; }));
  };
  const eventBody = (f, fd, e) => ({
    title: f.title, kind: f.kind, date: f.date, start_time: f.start_time, end_time: f.end_time, location: f.location,
    agenda: f.agenda, notes: f.notes !== undefined ? f.notes : (e ? e.notes : ''),
    all_members: f.who === 'all', attendees: fd.getAll('attendees').map(Number),
  });

  function newEvent(date) {
    state.newEventDate = date || null;
    modal({
      title: 'Nytt möte eller aktivitet',
      body: eventForm(null),
      submit: 'Boka',
      onOpen: eventFormOpen,
      onSubmit: async (f, form, fd) => {
        await api('POST', '/api/events', eventBody(f, fd, null));
        toast('Inbokat. Deltagarna har fått en notis.');
        render();
      },
    });
  }

  async function openEvent(id) {
    const { event: e } = await api('GET', `/api/events/${id}`);
    const who = e.all_members ? 'Alla medlemmar' : e.attendees.map(memberName).filter(Boolean).join(', ');
    const editable = can('calendar.edit');
    modal({
      title: e.title,
      body: `
        <div class="kv" style="border:1px solid var(--line);margin-bottom:16px">
          <div>Typ</div><div>${EVENT_KIND[e.kind]}</div>
          <div>Datum</div><div>${cap(fmtDateLong(e.date))}</div>
          <div>Tid</div><div>${e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : '<span class="muted">Ingen tid angiven</span>'}</div>
          <div>Plats</div><div>${esc(e.location) || '<span class="muted">Ingen plats angiven</span>'}</div>
          <div>Deltagare</div><div>${esc(who)}</div>
          <div>Bokad av</div><div>${esc(e.created_by_name || '')}</div>
        </div>
        <h4 style="font-size:14px;margin-bottom:6px">Agenda</h4>
        <p class="pre" style="margin-bottom:16px">${esc(e.agenda) || '<span class="muted">Ingen agenda.</span>'}</p>
        <h4 style="font-size:14px;margin-bottom:6px">Anteckningar</h4>
        <p class="pre" style="margin-bottom:16px">${esc(e.notes) || '<span class="muted">Inga anteckningar ännu.</span>'}</p>
        <h4 style="font-size:14px;margin-bottom:6px">Uppgifter från mötet</h4>
        ${e.tasks.length ? `<ul class="list" style="border:1px solid var(--line)">${e.tasks.map((t) => `<li><div class="main-text"><strong>${esc(t.title)}</strong><span>${esc(t.assignee_name || 'Ingen ansvarig')}${t.deadline ? `, deadline ${fmtDate(t.deadline)}` : ''}</span></div>${statusTag(t.status)}</li>`).join('')}</ul>` : '<p class="muted small">Inga uppgifter kopplade.</p>'}`,
      extra: `${editable ? '<button type="button" class="btn danger" data-modal-action="delete">Ställ in</button>' : ''}
        ${can('tasks.manage') ? '<button type="button" class="btn secondary" data-modal-action="task">Ny uppgift</button>' : ''}
        ${editable ? '<button type="button" class="btn secondary" data-modal-action="notes">Anteckningar</button><button type="button" class="btn secondary" data-modal-action="edit">Ändra</button>' : ''}`,
      actions: {
        edit: () => modal({
          title: `Ändra ${e.title}`,
          body: eventForm(e),
          onOpen: eventFormOpen,
          onSubmit: async (f, form, fd) => {
            await api('PUT', `/api/events/${e.id}`, eventBody(f, fd, e));
            toast('Ändringarna är sparade.');
            render();
          },
        }),
        notes: () => modal({
          title: `Anteckningar: ${e.title}`,
          body: `<label class="field"><span>Mötesanteckningar</span><textarea name="notes" maxlength="10000" style="min-height:240px" placeholder="Beslut, vem gör vad, till när">${esc(e.notes)}</textarea></label>
            <p class="form-note">Anteckningarna kan läsas av hela gruppen.</p>`,
          onSubmit: async (f) => {
            await api('PUT', `/api/events/${e.id}`, {
              title: e.title, kind: e.kind, date: e.date, start_time: e.start_time, end_time: e.end_time, location: e.location,
              agenda: e.agenda, notes: f.notes, all_members: !!e.all_members, attendees: e.attendees,
            });
            toast('Anteckningarna är sparade.');
            render();
          },
        }),
        task: () => taskModal(null, { event_id: e.id }),
        delete: async () => {
          if (!(await confirmBox('Ställ in', `Ställa in ${esc(e.title)} ${fmtDate(e.date)}? Agenda och anteckningar sparas i aktivitetsloggen.`, 'Ställ in'))) return;
          await api('DELETE', `/api/events/${e.id}`);
          toast('Händelsen är borttagen.');
          render();
        },
      },
    });
  }

  PAGES.kalender = async (route) => {
    if (!state.calMonth) { const n = new Date(); state.calMonth = new Date(n.getFullYear(), n.getMonth(), 1); }
    const first = state.calMonth;
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const days = [];
    for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); days.push(d); }
    const iso = (d) => d.toLocaleDateString('sv-SE');
    const [grid, upcoming] = await Promise.all([
      api('GET', `/api/events?from=${iso(days[0])}&to=${iso(days[41])}`),
      api('GET', `/api/events?from=${today()}&to=${addDays(today(), 120)}`),
      state.members.length ? null : loadMembers(),
    ]);
    const byDay = {};
    for (const e of grid.events) (byDay[e.date] = byDay[e.date] || []).push(e);
    const monthLabel = first.toLocaleDateString('sv-SE', { month: 'long', year: 'numeric' });

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Kalender</h2><p>Gemensam kalender för hela företaget.</p></div>
        ${can('calendar.edit') ? '<div class="actions"><button class="btn" data-action="new">Nytt möte</button></div>' : ''}
      </div>
      <div class="grid-main">
        <div class="cal">
          <div class="cal-head">
            <button class="btn secondary small" data-action="prev" aria-label="Föregående månad">Föregående</button>
            <h3>${monthLabel}</h3>
            <div style="display:flex;gap:6px"><button class="btn ghost small" data-action="todayMonth">Idag</button><button class="btn secondary small" data-action="next" aria-label="Nästa månad">Nästa</button></div>
          </div>
          <div class="cal-grid">
            ${['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}
            ${days.map((d) => {
              const k = iso(d);
              return `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' other' : ''}${k === today() ? ' today' : ''}" ${can('calendar.edit') ? `data-action="dayNew" data-date="${k}"` : ''}>
                <span class="n">${d.getDate()}</span>
                ${(byDay[k] || []).map((e) => `<button type="button" class="cal-ev k-${e.kind}" data-action="open" data-id="${e.id}" title="${esc(e.title)}">${e.start_time ? `${e.start_time} ` : ''}${esc(e.title)}</button>`).join('')}
              </div>`;
            }).join('')}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Kommande</h3></div>
          ${upcoming.events.length ? `<ul class="list">${upcoming.events.slice(0, 12).map((e) => `
            <li class="clickable" data-action="open" data-id="${e.id}">
              <div style="display:flex;gap:12px;align-items:center;min-width:0">${dateBlock(e.date)}
                <div class="main-text"><strong>${esc(e.title)}</strong><span>${[e.start_time, e.location].filter(Boolean).map(esc).join(', ') || EVENT_KIND[e.kind]}</span></div></div>
            </li>`).join('')}</ul>` : '<div class="panel-empty">Inget inbokat framåt.</div>'}
        </div>
      </div>`;

    state.actions.prev = () => { state.calMonth = new Date(first.getFullYear(), first.getMonth() - 1, 1); render(); };
    state.actions.next = () => { state.calMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1); render(); };
    state.actions.todayMonth = () => { state.calMonth = null; render(); };
    state.actions.open = (el) => openEvent(Number(el.dataset.id));
    state.actions.new = () => newEvent(null);
    state.actions.dayNew = (el) => newEvent(el.dataset.date);

    const openId = route.query.get('event');
    if (openId) {
      history.replaceState(null, '', '#/kalender');
      openEvent(Number(openId)).catch((e) => toast(e.message, true));
    }
  };

  // =====================================================================
  // Uppgifter
  // =====================================================================
  async function taskModal(t, preset = {}) {
    if (!state.members.length) await loadMembers();
    const ev = await api('GET', `/api/events?from=${addDays(today(), -60)}&to=${addDays(today(), 180)}`);
    const manage = can('tasks.manage');
    const v = t || { status: 'todo', priority: 'normal', department: 'Övrigt', ...preset };
    if (!manage) {
      const own = t.assignee_id === state.me.user.id;
      modal({
        title: t.title,
        body: `
          <div class="kv" style="border:1px solid var(--line);margin-bottom:16px">
            <div>Status</div><div>${STATUS[t.status]}</div>
            <div>Ansvarig</div><div>${esc(t.assignee_name || 'Ingen')}</div>
            <div>Avdelning</div><div>${esc(t.department)}</div>
            <div>Deadline</div><div>${t.deadline ? fmtDate(t.deadline) : 'Ingen'}</div>
            <div>Prioritet</div><div>${PRIORITY[t.priority]}</div>
            ${t.event_title ? `<div>Möte</div><div>${esc(t.event_title)}</div>` : ''}
          </div>
          <p class="pre">${esc(t.description) || '<span class="muted">Ingen beskrivning.</span>'}</p>
          ${own ? `<label class="field" style="margin-top:16px"><span>Ändra status</span><select name="status">${options(Object.entries(STATUS), t.status)}</select></label>` : ''}`,
        onSubmit: own ? async (f) => {
          await api('PUT', `/api/tasks/${t.id}`, { status: f.status, statusOnly: true });
          toast('Statusen är ändrad.');
          render();
        } : null,
      });
      return;
    }
    modal({
      title: t ? 'Ändra uppgift' : 'Ny uppgift',
      body: `
        <label class="field"><span>Rubrik</span><input type="text" name="title" maxlength="150" value="${esc(v.title)}" placeholder="Beställa nya produkter" required></label>
        <label class="field"><span>Beskrivning</span><textarea name="description" maxlength="4000">${esc(v.description)}</textarea></label>
        <div class="row">
          <label class="field"><span>Ansvarig</span><select name="assignee_id">${options([['', 'Ingen ansvarig'], ...state.members.map((m) => [m.id, m.name])], v.assignee_id)}</select></label>
          <label class="field"><span>Avdelning</span><select name="department">${options(state.meta.departments.map((x) => [x, x]), v.department)}</select></label>
        </div>
        <div class="row3">
          <label class="field"><span>Deadline</span><input type="date" name="deadline" value="${esc(v.deadline || '')}"></label>
          <label class="field"><span>Prioritet</span><select name="priority">${options(Object.entries(PRIORITY), v.priority)}</select></label>
          <label class="field"><span>Status</span><select name="status">${options(Object.entries(STATUS), v.status)}</select></label>
        </div>
        <label class="field"><span>Kopplat till möte</span><select name="event_id">${options([['', 'Inget möte'], ...ev.events.map((e) => [e.id, `${e.title}, ${fmtDate(e.date)}`])], v.event_id)}</select></label>
        ${t ? `<p class="form-note">Skapad av ${esc(t.created_by_name || '')} ${fmtWhen(t.created_at)}.</p>` : ''}`,
      extra: t ? '<button type="button" class="btn danger" data-modal-action="delete">Ta bort</button>' : '',
      submit: t ? 'Spara' : 'Skapa uppgift',
      actions: {
        delete: async () => {
          if (!(await confirmBox('Ta bort uppgift', `Ta bort ${esc(t.title)}?`, 'Ta bort'))) return;
          await api('DELETE', `/api/tasks/${t.id}`);
          toast('Uppgiften är borttagen.');
          render();
        },
      },
      onSubmit: async (f) => {
        if (t) await api('PUT', `/api/tasks/${t.id}`, f);
        else await api('POST', '/api/tasks', f);
        toast(t ? 'Uppgiften är sparad.' : 'Uppgiften är skapad.');
        render();
      },
    });
  }

  PAGES.uppgifter = async () => {
    const [{ tasks }] = await Promise.all([api('GET', '/api/tasks'), loadMembers()]);
    const me = state.me.user.id;
    const manage = can('tasks.manage');
    const filters = [['all', 'Alla'], ['mine', 'Mina'], ['high', 'Hög prioritet'], ['late', 'Försenade']];
    const t0 = today();
    const visible = tasks.filter((t) => {
      if (state.taskFilter === 'mine') return t.assignee_id === me;
      if (state.taskFilter === 'high') return t.priority === 'high';
      if (state.taskFilter === 'late') return t.status !== 'done' && t.deadline && t.deadline < t0;
      return true;
    });
    const card = (t) => {
      const late = t.status !== 'done' && t.deadline && t.deadline < t0;
      const canStatus = manage || t.assignee_id === me;
      return `<div class="card${t.priority === 'high' ? ' prio-high' : ''}" data-action="open" data-id="${t.id}">
        <h4>${esc(t.title)}</h4>
        <div class="meta">
          <span>${esc(t.assignee_name || 'Ingen ansvarig')}</span>
          ${t.deadline ? `<span class="tag ${late ? 'red' : ''}">${late ? 'Försenad ' : ''}${fmtDate(t.deadline)}</span>` : ''}
          <span class="tag">${esc(t.department)}</span>
          ${t.priority === 'high' ? '<span class="tag red">Hög</span>' : ''}
        </div>
        ${canStatus ? `<select class="status-select" data-status="${t.id}" aria-label="Status">${options(Object.entries(STATUS), t.status)}</select>` : ''}
      </div>`;
    };

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Uppgifter</h2><p>${tasks.filter((t) => t.status !== 'done').length} kvar att genomföra.</p></div>
        <div class="actions">
          <div class="filters">${filters.map(([v, l]) => `<button data-action="filter" data-v="${v}" class="${state.taskFilter === v ? 'active' : ''}">${l}</button>`).join('')}</div>
          ${manage ? '<button class="btn" data-action="new">Ny uppgift</button>' : ''}
        </div>
      </div>
      <div class="board">
        ${Object.entries(STATUS).map(([k, label]) => {
          const list = visible.filter((t) => t.status === k);
          return `<div class="column"><div class="column-head"><span>${label}</span><span class="muted">${list.length}</span></div>
            <div class="column-body">${list.map(card).join('') || '<div class="muted small" style="padding:6px">Inga uppgifter.</div>'}</div></div>`;
        }).join('')}
      </div>`;

    view.querySelectorAll('select[data-status]').forEach((s) => {
      s.addEventListener('click', (ev) => ev.stopPropagation());
      s.addEventListener('change', async () => {
        try {
          await api('PUT', `/api/tasks/${s.dataset.status}`, { status: s.value, statusOnly: true });
          toast(`Status: ${STATUS[s.value]}.`);
          render();
        } catch (e) { toast(e.message, true); render(); }
      });
    });
    state.actions.filter = (el) => { state.taskFilter = el.dataset.v; render(); };
    state.actions.new = () => taskModal(null);
    state.actions.open = (el) => taskModal(tasks.find((t) => t.id === Number(el.dataset.id)));
  };

  // =====================================================================
  // Aktivitetslogg
  // =====================================================================
  PAGES.logg = async () => {
    const d = await api('GET', `/api/activity${state.logArea ? `?area=${state.logArea}` : ''}`);
    const areas = ['', 'economy', 'products', 'team', 'calendar', 'tasks', 'settings']
      .filter((a) => !a || (a !== 'economy' || can('economy.view')) && (a !== 'products' || can('products.view')));
    view.innerHTML = `
      <div class="page-head">
        <div><h2>Aktivitetslogg</h2><p>Vem som har ändrat vad. Viktiga ändringar visar tidigare värden.</p></div>
        <div class="filters">${areas.map((a) => `<button data-action="area" data-v="${a}" class="${state.logArea === a ? 'active' : ''}">${a ? AREA[a] : 'Alla'}</button>`).join('')}</div>
      </div>
      <div class="panel">
        ${d.activity.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Tid</th><th>Vem</th><th class="hide-mobile">Område</th><th>Händelse</th></tr></thead>
          <tbody>${d.activity.map((a) => `<tr>
            <td class="num small">${fmtWhen(a.created_at)}</td>
            <td>${esc(a.user_name || '')}</td>
            <td class="hide-mobile"><span class="tag">${AREA[a.area] || a.area}</span></td>
            <td>${esc(a.summary)}${diffHtml(a.old_value, a.new_value)}</td>
          </tr>`).join('')}</tbody></table></div>` : '<div class="panel-empty">Ingen aktivitet ännu.</div>'}
      </div>`;
    state.actions.area = (el) => { state.logArea = el.dataset.v; render(); };
  };

  // =====================================================================
  // Inställningar
  // =====================================================================
  PAGES.installningar = async () => {
    const [c] = await Promise.all([api('GET', '/api/company'), loadMembers()]);
    const others = state.members.filter((m) => m.id !== state.me.user.id);
    view.innerHTML = `
      <div class="page-head"><div><h2>Inställningar</h2><p>Företaget och ditt konto.</p></div></div>
      <div class="grid2">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Företaget</h3></div>
            <div class="panel-body">
              ${can('company.settings') ? `<form data-form="company">
                <div class="form-error" hidden></div>
                <label class="field"><span>Företagsnamn</span><input type="text" name="name" maxlength="80" value="${esc(c.name)}" required></label>
                <button class="btn" type="submit">Spara namn</button>
              </form>` : `<div class="kv" style="border:1px solid var(--line)"><div>Företagsnamn</div><div>${esc(c.name)}</div></div>`}
            </div>
            <div class="kv" style="border-top:1px solid var(--line)">
              <div>VD</div><div>${esc(c.owner.name)}</div>
              <div>Skapat</div><div>${fmtDate(c.createdAt.slice(0, 10))} ${c.createdAt.slice(0, 4)}</div>
              <div>Typ</div><div>${c.kind === 'uf' ? 'UF-företag' : 'Företag'}</div>
              ${c.inviteCode ? `<div>Inbjudningskod</div><div><span class="code">${esc(c.inviteCode)}</span></div>` : ''}
            </div>
            ${can('company.settings') ? `<div class="panel-body" style="border-top:1px solid var(--line)">
              <p class="small muted" style="margin-bottom:10px">Skapa en ny kod om den gamla har spridits till fel personer. Den gamla slutar gälla direkt.</p>
              <button class="btn secondary" data-action="newCode">Skapa ny inbjudningskod</button></div>` : ''}
          </div>
          ${state.me.isOwner ? `<div class="panel">
            <div class="panel-head"><h3>Överlåt VD-rollen</h3></div>
            <div class="panel-body">
              ${others.length ? `<form data-form="transfer">
                <div class="form-error" hidden></div>
                <p class="form-note">Den nya VD:n får full behörighet. Du blir kvar som medlem med rollen Vice VD.</p>
                <label class="field"><span>Ny VD</span><select name="userId">${options(others.map((m) => [m.id, m.name]))}</select></label>
                <label class="field"><span>Bekräfta med ditt lösenord</span><input type="password" name="password" autocomplete="current-password" required></label>
                <button class="btn danger" type="submit">Överlåt VD-rollen</button>
              </form>` : '<p class="muted small">Det finns inga andra medlemmar att överlåta till ännu.</p>'}
            </div>
          </div>` : ''}
        </div>
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Mitt konto</h3></div>
            <div class="panel-body">
              <form data-form="account">
                <div class="form-error" hidden></div>
                <label class="field"><span>Namn</span><input type="text" name="name" maxlength="80" value="${esc(state.me.user.name)}" required></label>
                <label class="field"><span>E-postadress</span><input type="email" value="${esc(state.me.user.email)}" disabled></label>
                <button class="btn" type="submit">Spara</button>
              </form>
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Byt lösenord</h3></div>
            <div class="panel-body">
              <form data-form="password">
                <div class="form-error" hidden></div>
                <label class="field"><span>Nuvarande lösenord</span><input type="password" name="current" autocomplete="current-password" required></label>
                <label class="field"><span>Nytt lösenord</span><input type="password" name="next" autocomplete="new-password" minlength="8" required><small>Minst 8 tecken. Du loggas ut på andra enheter.</small></label>
                <button class="btn" type="submit">Byt lösenord</button>
              </form>
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Hjälp och kontakt</h3></div>
            <div class="panel-body">
              <p class="small muted" style="margin-bottom:14px">Hittat ett fel eller har ett förslag? Skicka det till oss så fixar vi det.</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <a class="btn" href="/rapportera.html?fran=app">Rapportera fel</a>
                <a class="btn secondary" href="mailto:luckeluckeson@gmail.com">Kontakta oss</a>
              </div>
              <p class="small muted" style="margin-top:14px">&copy; 2026 Samvo. Ägd av Voltuqe.</p>
            </div>
          </div>
          <div class="panel">
            <div class="panel-body" style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn secondary" data-action="logout">Logga ut</button>
              ${state.me.isOwner ? '' : '<button class="btn danger" data-action="leave">Lämna företaget</button>'}
            </div>
          </div>
        </div>
      </div>`;

    state.forms.company = async (f) => {
      await api('PUT', '/api/company', f);
      await refreshMe();
      toast('Företagsnamnet är sparat.');
      render();
    };
    state.forms.account = async (f) => {
      await api('PUT', '/api/account', f);
      await refreshMe();
      toast('Namnet är sparat.');
      render();
    };
    state.forms.password = async (f, form) => {
      await api('POST', '/api/account/password', f);
      form.reset();
      toast('Lösenordet är bytt.');
    };
    state.forms.transfer = async (f) => {
      const name = memberName(Number(f.userId));
      if (!(await confirmBox('Överlåt VD-rollen', `Göra ${esc(name)} till VD? Du kan inte ångra detta själv.`, 'Överlåt'))) return;
      await api('POST', '/api/company/transfer', { userId: Number(f.userId), password: f.password });
      await refreshMe();
      toast(`${name} är ny VD.`);
      render();
    };
    state.actions.newCode = async () => {
      if (!(await confirmBox('Ny inbjudningskod', 'Skapa en ny kod? Den gamla slutar gälla direkt.', 'Skapa ny kod'))) return;
      await api('POST', '/api/company/invite-code');
      toast('En ny kod är skapad.');
      render();
    };
    state.actions.logout = async () => {
      await api('POST', '/api/auth/logout');
      location.href = '/konto.html';
    };
    state.actions.leave = async () => {
      if (!(await confirmBox('Lämna företaget', `Lämna ${esc(state.me.company.name)}? Du förlorar direkt åtkomst till företagets information.`, 'Lämna'))) return;
      await api('POST', '/api/members/leave');
      location.href = '/konto.html';
    };
  };

  // ---------- Händelser ----------
  view.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || !view.contains(el)) return;
    // En knapp i en kalenderruta ska inte också öppna "nytt möte" för dagen.
    if (el.dataset.action === 'dayNew' && ev.target.closest('.cal-ev')) return;
    const fn = state.actions[el.dataset.action];
    if (!fn) return;
    try { await fn(el); } catch (e) { toast(e.message, true); }
  });

  view.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-form]');
    if (!form) return;
    ev.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('button[type=submit]');
    if (err) err.hidden = true;
    btn.disabled = true;
    try {
      await state.forms[form.dataset.form](Object.fromEntries(new FormData(form)), form);
    } catch (e) {
      if (err) { err.textContent = e.message; err.hidden = false; } else toast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#menu-btn').addEventListener('click', () => setSidebar(true));
  $('#scrim').addEventListener('click', () => setSidebar(false));
  $('#bottomnav').addEventListener('click', (ev) => { if (ev.target.closest('#bottom-menu')) setSidebar(true); });
  $('#notif-btn').addEventListener('click', (ev) => { ev.stopPropagation(); toggleNotifs(); });
  $('#notif-panel').addEventListener('click', (ev) => {
    const li = ev.target.closest('li[data-link]');
    if (li && li.dataset.link) { location.hash = li.dataset.link; $('#notif-panel').hidden = true; }
  });
  document.addEventListener('click', (ev) => {
    const p = $('#notif-panel');
    if (!p.hidden && !p.contains(ev.target)) p.hidden = true;
  });
  window.addEventListener('hashchange', render);

  // ---------- Start ----------
  (async function start() {
    try {
      await refreshMe();
      if (state.me.status !== 'active') return;
      state.meta = await api('GET', '/api/meta');
      if (!location.hash) location.replace('#/oversikt');
      if (can('members.manage')) {
        const d = await api('GET', '/api/members');
        state.pending = d.members.filter((m) => m.status === 'pending').length;
        state.members = d.members.filter((m) => m.status === 'active');
      } else await loadMembers();
      await render();
      loadNotifs();
      setInterval(loadNotifs, 60000);
    } catch (e) {
      view.innerHTML = `<div class="panel"><div class="panel-empty">${esc(e.message)}</div></div>`;
    }
  }());
})();

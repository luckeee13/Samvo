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
  const AREA = { economy: 'Ekonomi', products: 'Produkter', team: 'Team', calendar: 'Kalender', tasks: 'Uppgifter', settings: 'Inställningar', documents: 'Dokument' };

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

  // ---------- Tomma lägen och laddningsskelett ----------
  const EMPTY_ICON = { calendar: 'calendar', tasks: 'tasks', log: 'log', money: 'wallet', box: 'box', chat: 'chat', folder: 'folder', bell: 'bell' };
  function empty(kind, title, text, action = '') {
    return `<div class="empty empty-${kind}"><span class="empty-art">${icon(EMPTY_ICON[kind] || 'file')}</span><b>${title}</b><p>${text}</p>${action ? `<div class="empty-action">${action}</div>` : ''}</div>`;
  }
  function skeleton() {
    const line = (w, h = 14) => `<span class="sk" style="width:${w};height:${h}px"></span>`;
    return `<div class="skeleton" aria-busy="true" aria-label="Laddar">
      <div class="sk-head">${line('120px', 12)}${line('260px', 40)}${line('200px')}</div>
      <div class="sk-block"></div>
      <div class="sk-grid">
        <div class="sk-panel">${line('40%', 16)}${line('90%')}${line('75%')}${line('85%')}</div>
        <div class="sk-panel">${line('50%', 16)}${line('80%')}${line('65%')}</div>
      </div>
    </div>`;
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
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    clip: '<path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.6 8.6a2 2 0 0 1-2.8-2.8L15.5 7"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    download: '<path d="M12 4v12M6 11l6 6 6-6M4 20h16"/>',
    bag: '<path d="M6 7h12l1 13H5z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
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
    { id: 'salj', label: 'Sälj', icon: 'bag', perm: 'sales.register' },
    { id: 'produkter', label: 'Produkter', icon: 'box', perm: 'products.view' },
    { id: 'team', label: 'Team', icon: 'users' },
    { id: 'kalender', label: 'Kalender', icon: 'calendar', group: 'Planering' },
    { id: 'uppgifter', label: 'Uppgifter', icon: 'tasks' },
    { id: 'meddelanden', label: 'Meddelanden', icon: 'chat' },
    { id: 'dokument', label: 'Dokument', icon: 'folder' },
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
      <a href="#/${n.id}" class="${route.page === n.id ? 'active' : ''}">${icon(n.icon)}${n.label}${n.id === 'team' && state.pending ? `<span class="badge">${state.pending}</span>` : ''}${n.id === 'meddelanden' && state.chatUnread ? `<span class="badge">${state.chatUnread}</span>` : ''}</a>`).join('');
    const roleText = state.me.isOwner ? ['VD', ...state.me.roles] : state.me.roles;
    $('#me-box').innerHTML = `<div class="avatar ${avClass(state.me.user.name)}">${esc(initials(state.me.user.name))}</div>
      <div style="min-width:0"><strong>${esc(state.me.user.name)}</strong><span class="r">${esc(roleText.join(', ') || 'Ingen roll ännu')}</span></div>`;
    const bottom = can('sales.register') ? ['oversikt', 'salj', 'uppgifter', 'meddelanden'] : ['oversikt', 'uppgifter', 'kalender', 'meddelanden'];
    $('#bottomnav').innerHTML = bottom.map((id) => {
      const n = NAV.find((x) => x.id === id);
      return `<a href="#/${id}" class="${route.page === id ? 'active' : ''}${id === 'salj' ? ' sell' : ''}">${icon(n.icon)}${n.label}</a>`;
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
    clearInterval(state.timer);
    state.timer = null;
    state.actions = {};
    state.forms = {};
    const skTimer = setTimeout(() => { view.innerHTML = skeleton(); }, 120);
    try {
      await PAGES[route.page](route);
    } catch (e) {
      view.innerHTML = `<div class="panel"><div class="panel-empty">${esc(e.message)}</div></div>`;
    } finally {
      clearTimeout(skTimer);
    }
  }

  async function refreshMe() {
    state.me = await api('GET', '/api/me');
    if (state.me.status !== 'active') { location.href = '/konto.html'; }
  }

  // ---------- Viloläge ----------
  // En lugn helskärm med loggan. Allt rör sig med CSS (transform och opacity), så det drar nästan ingen ström.
  function enterRest() {
    if (document.getElementById('rest')) return;
    const el = document.createElement('div');
    el.id = 'rest';
    el.className = 'rest';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Viloläge');
    // Samma uppbyggnad som er banner: mörkgrönt till vänster, gröna och krämfärgade fält till höger.
    el.innerHTML = `
      <div class="rest-art" aria-hidden="true">
        <div class="rf f1"></div><div class="rf f2"></div><div class="rf f3"></div><div class="rf f4"></div>
        <svg class="rest-lines" viewBox="0 0 1440 900" preserveAspectRatio="none">
          <path d="M560 0 L760 300 L1010 300" /><path d="M700 900 L860 640 L1120 640 L1240 900" />
        </svg>
      </div>
      <div class="rest-content">
        <div class="rest-lockup">
          <img src="/img/samvo-mark-light.png" alt="">
          <div><b>Samvo</b><span>Plattform för ung företagsamhet</span></div>
        </div>
        <div class="rest-time" id="rest-time"></div>
        <div class="rest-date" id="rest-date"></div>
        <div class="rest-info"><span class="rest-company">${esc(state.me.company.name)}</span><span class="rest-line" id="rest-line"></span></div>
      </div>
      <button type="button" class="rest-exit" id="rest-exit">Gå ur viloläge</button>`;
    document.body.appendChild(el);

    const timeEl = el.querySelector('#rest-time');
    const dateEl = el.querySelector('#rest-date');
    const lineEl = el.querySelector('#rest-line');
    const tickClock = () => {
      const d = new Date();
      timeEl.textContent = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
      dateEl.textContent = cap(d.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }));
    };
    tickClock();

    // Företagets riktiga siffror, en i taget. Bara det man har behörighet att se.
    let lines = [];
    let idx = 0;
    const showLine = () => {
      if (!lines.length) return;
      lineEl.classList.remove('in');
      setTimeout(() => { lineEl.textContent = lines[idx % lines.length]; lineEl.classList.add('in'); idx++; }, 450);
    };
    api('GET', '/api/dashboard').then((d) => {
      if (d.goal) lines.push(`${d.goal.title}: ${kr(d.goal.progress)} av ${kr(d.goal.amount)}`);
      if (d.economy) { lines.push(`I kassan just nu: ${kr(d.economy.balance)}`); lines.push(`Sålt hittills: ${kr(d.economy.income)}`); }
      if (d.products) lines.push(`${d.products.totalStock} produkter i lager`);
      if (d.upcoming && d.upcoming[0]) lines.push(`Nästa: ${d.upcoming[0].title}, ${fmtDate(d.upcoming[0].date)}${d.upcoming[0].start_time ? ` kl. ${d.upcoming[0].start_time}` : ''}`);
      lines.push(`${d.memberCount} ${d.memberCount === 1 ? 'person' : 'personer'} i teamet`);
      showLine();
    }).catch(() => {});
    const timer = setInterval(tickClock, 10000);
    const lineTimer = setInterval(showLine, 7000);

    requestAnimationFrame(() => el.classList.add('on'));
    try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); } catch { /* stöds inte */ }

    const exit = () => {
      clearInterval(timer);
      clearInterval(lineTimer);
      document.removeEventListener('keydown', onKey);
      el.classList.remove('on');
      setTimeout(() => el.remove(), 500);
      try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch { /* stöds inte */ }
      setTimeout(() => window.scrollTo(0, window.scrollY), 300);
    };
    const onKey = (ev) => { if (ev.key === 'Escape') exit(); };
    document.addEventListener('keydown', onKey);
    el.querySelector('#rest-exit').addEventListener('click', exit);
    el.querySelector('#rest-exit').focus();
  }

  // ---------- Tema ----------
  function themePref() { try { return localStorage.getItem('samvo-theme') || 'light'; } catch { return 'light'; } }
  function setTheme(v) {
    try { localStorage.setItem('samvo-theme', v); } catch { /* privat läge */ }
    const dark = v === 'dark' || (v === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }

  // ---------- Notiser ----------
  async function loadNotifs() {
    try {
      const d = await api('GET', '/api/notifications');
      const c = $('#notif-count');
      c.textContent = d.unread;
      c.hidden = !d.unread;
      if (d.chatUnread !== state.chatUnread) {
        state.chatUnread = d.chatUnread;
        renderChrome(parseRoute());
      }
      showDeviceNotifications(d.notifications);
      return d;
    } catch { return null; }
  }

  // Visar nya notiser som systemnotiser på datorn eller mobilen (när man har slagit på det).
  function showDeviceNotifications(list) {
    const maxId = list.reduce((m, n) => Math.max(m, n.id), 0);
    if (state.lastNotifId === undefined) { state.lastNotifId = maxId; return; }
    const fresh = list.filter((n) => !n.read && n.id > state.lastNotifId).reverse();
    state.lastNotifId = Math.max(state.lastNotifId, maxId);
    if (!fresh.length || !pref('notify', false) || !('Notification' in window) || Notification.permission !== 'granted') return;
    for (const n of fresh.slice(-3)) {
      const opts = { body: n.text, icon: '/img/icon-192.png', badge: '/img/icon-192.png', tag: `samvo-${n.id}`, data: { link: n.link } };
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then((reg) => reg.showNotification('Samvo', opts)).catch(() => {});
      } else {
        try { new Notification('Samvo', opts); } catch { /* stöds inte */ }
      }
    }
  }

  async function toggleNotifs() {
    const panel = $('#notif-panel');
    if (!panel.hidden) { panel.hidden = true; return; }
    const d = await loadNotifs();
    if (!d) return;
    panel.innerHTML = `<div class="panel-head"><h3>Notiser</h3></div>${d.notifications.length
      ? `<ul class="list">${d.notifications.map((n) => `<li class="${n.read ? '' : 'unread'}" data-link="${esc(n.link)}">${esc(n.text)}<small>${fmtWhen(n.created_at)}</small></li>`).join('')}</ul>`
      : empty('bell', 'Inga notiser', 'Du får en notis när något händer som gäller dig.')}`;
    panel.hidden = false;
    if (d.unread) { await api('POST', '/api/notifications/read'); $('#notif-count').hidden = true; }
  }

  // =====================================================================
  // Översikt
  // =====================================================================
  PAGES.oversikt = async (route) => {
    const d = await api('GET', '/api/dashboard');
    state.pending = d.pendingCount || 0;
    renderChrome(parseRoute());
    const money = d.economy ? [
      { k: 'Kassa', v: kr(d.economy.balance), d: 'Tillgängliga pengar' },
      { k: 'Intäkter', v: kr(d.economy.income), d: 'Det ni har tjänat' },
      { k: 'Kostnader', v: kr(d.economy.expense), d: 'Det ni har lagt ut' },
      { k: d.economy.result >= 0 ? 'Vinst' : 'Förlust', v: kr(d.economy.result), d: 'Intäkter minus kostnader' },
    ] : [];
    const stats = [];
    if (d.products) stats.push({ k: 'Produkter', v: `${d.products.totalStock} st`, d: 'Totalt lagersaldo', href: '#/produkter' });
    stats.push({ k: 'Teamet', v: d.memberCount, d: 'Medlemmar', href: '#/team' });
    stats.push({ k: 'Uppgifter', v: d.openTasks, d: 'Kvar att genomföra', href: '#/uppgifter' });
    const todayText = cap(new Date().toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }));
    const firstName = state.me.user.name.trim().split(/\s+/)[0];

    view.innerHTML = `
      <div class="page-head">
        <div><h2>${esc(d.company.name)}</h2><p>Översikt, ${todayText.charAt(0).toLowerCase() + todayText.slice(1)}</p></div>
      </div>
      ${d.pendingCount ? `<div class="notice amber"><span>${d.pendingCount === 1 ? 'En person väntar' : `${d.pendingCount} personer väntar`} på att bli godkänd.</span><a class="btn small" href="#/team">Visa förfrågningar</a></div>` : ''}
      ${onboardingHtml(d.onboarding)}
      ${goalHtml(d)}
      ${money.length ? `<div class="stats">
        ${money.map((s) => `<div class="stat"><div class="k">${s.k}</div><div class="v">${esc(s.v)}</div><div class="d">${s.d}</div></div>`).join('')}
      </div>` : ''}
      <div class="stats light cols-${stats.length}">
        ${stats.map((s) => `<a class="stat" href="${s.href}"><div class="k">${s.k}</div><div class="v">${esc(s.v)}</div><div class="d">${s.d}</div></a>`).join('')}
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
              </li>`).join('')}</ul>` : empty('calendar', 'Inget inbokat', 'Möten, mässor och deadlines visas här.', can('calendar.edit') ? '<a class="btn small" href="#/kalender">Boka ett möte</a>' : '')}
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Mina uppgifter</h3><a class="btn ghost small" href="#/uppgifter">Alla uppgifter</a></div>
            ${d.myTasks.length ? `<ul class="list">${d.myTasks.map((t) => `
              <li><div class="main-text"><strong>${esc(t.title)}</strong><span>${t.deadline ? `Deadline ${fmtDate(t.deadline)}` : 'Ingen deadline'}</span></div>${statusTag(t.status)}</li>`).join('')}</ul>`
              : empty('tasks', 'Inga öppna uppgifter', 'Uppgifter som tilldelas dig visas här.')}
          </div>
        </div>
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Senaste aktivitet</h3>${can('log.view') ? '<a class="btn ghost small" href="#/logg">Hela loggen</a>' : ''}</div>
            ${d.activity.length ? `<ul class="list feed">${d.activity.map((a) => `<li><strong>${esc(a.user_name || 'Okänd')}</strong> ${esc(lower(a.summary))}<div class="when">${fmtWhen(a.created_at)}</div></li>`).join('')}</ul>`
              : empty('log', 'Ingen aktivitet än', 'När någon säljer, bokar eller ändrar något syns det här.')}
          </div>
          ${d.products ? `<div class="panel">
            <div class="panel-head"><h3>Lågt lager</h3></div>
            ${d.products.lowStock.length ? `<ul class="list">${d.products.lowStock.map((p) => `
              <li class="clickable" data-action="product" data-id="${p.id}"><div class="main-text"><strong>${esc(p.name)}</strong><span>Varning vid ${p.low_stock} st</span></div><span class="tag ${p.stock === 0 ? 'red' : 'amber'}">${p.stock} st kvar</span></li>`).join('')}</ul>`
              : '<div class="panel-empty">Alla produkter har tillräckligt i lager.</div>'}
          </div>` : ''}
        </div>
      </div>`;
    state.actions.skipOnboarding = async () => {
      await api('POST', '/api/onboarding/dismiss');
      const el = view.querySelector('.onboard');
      if (el) { el.classList.add('closing'); setTimeout(() => render(), 250); } else render();
    };
    state.actions.goal = () => modal({
      title: d.goal ? 'Ändra försäljningsmål' : 'Sätt ett försäljningsmål',
      body: `<p class="form-note">Målet räknas på det ni har sålt, utan insatskapital och ingående saldo. När ni når det får hela gruppen en notis.</p>
        <label class="field"><span>Vad heter målet?</span><input type="text" name="title" maxlength="60" value="${esc(d.goal ? d.goal.title : '')}" placeholder="Till exempel Julmålet"></label>
        <label class="field"><span>Belopp (kr)</span><input type="number" name="amount" min="1" step="1" inputmode="numeric" value="${d.goal ? krIn(d.goal.amount) : ''}" required><small>Lämna tomt och spara för att ta bort målet.</small></label>`,
      onSubmit: async (f) => {
        await api('PUT', '/api/company/goal', f);
        toast(f.amount ? 'Målet är sparat.' : 'Målet är borttaget.');
        render();
      },
    });
    // Firande första gången man ser att målet är nått (en gång per mål och webbläsare).
    if (d.goal && d.goal.reachedAt) {
      const key = `samvo-goal-${state.me.company.id}-${d.goal.reachedAt}`;
      let seen = false;
      try { seen = localStorage.getItem(key) === '1'; localStorage.setItem(key, '1'); } catch { seen = true; }
      if (!seen) setTimeout(celebrateGoal, 400);
    }
    if (route.query.get('mal') === '1' && d.canSetGoal) { history.replaceState(null, '', '#/oversikt'); state.actions.goal(); }
    state.actions.event = (el) => { location.hash = `#/kalender?event=${el.dataset.id}`; };
    state.actions.product = (el) => { location.hash = `#/produkter/${el.dataset.id}`; };
  };

  const lower = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : '');
  const dateBlock = (iso) => {
    const d = new Date(`${iso}T12:00:00`);
    return `<div class="date-block"><b>${d.getDate()}</b><i>${d.toLocaleDateString('sv-SE', { month: 'short' }).replace('.', '')}</i></div>`;
  };
  const statusTag = (s) => `<span class="tag ${s === 'done' ? 'green' : s === 'doing' ? 'ink' : ''}">${STATUS[s]}</span>`;

  // ---------- Välkomstflöde ----------
  function onboardingHtml(steps) {
    if (!steps) return '';
    const done = steps.filter((s) => s.done).length;
    if (done === steps.length) {
      return `<div class="onboard onboard-done">
        <div><b>Allt är på plats</b><p>Alla steg är klara. Rutan kan stängas.</p></div>
        <button class="btn small" data-action="skipOnboarding">Stäng</button>
      </div>`;
    }
    return `<div class="onboard">
      <div class="onboard-head">
        <div><small>Kom igång</small><h3>Sätt upp ${esc(state.me.company.name)} på några minuter</h3></div>
        <div class="onboard-progress"><b>${done} av ${steps.length}</b><span><i style="width:${(done / steps.length) * 100}%"></i></span></div>
      </div>
      <ol class="onboard-steps">${steps.map((s) => `
        <li class="${s.done ? 'done' : ''}">
          <span class="onboard-check">${s.done ? icon('tasks') : ''}</span>
          <span class="onboard-text"><b>${esc(s.label)}</b><small>${esc(s.text)}</small></span>
          ${s.done ? '<span class="tag green">Klart</span>' : `<a class="btn secondary small" href="${esc(s.link)}">Gör det</a>`}
        </li>`).join('')}</ol>
      <button class="onboard-skip" data-action="skipOnboarding">Hoppa över</button>
    </div>`;
  }

  // ---------- Försäljningsmål ----------
  function goalHtml(d) {
    const g = d.goal;
    if (!g) {
      return d.canSetGoal ? `<div class="goal goal-empty">
        <span class="goal-icon">${icon('target')}</span>
        <div><b>Sätt ett försäljningsmål</b><p>Ett gemensamt mål att jaga, till exempel 10 000 kr till jul. Hela gruppen får en notis när ni når det.</p></div>
        <button class="btn" data-action="goal">Sätt mål</button>
      </div>` : '';
    }
    const pct = Math.min(100, Math.round((g.progress / g.amount) * 100));
    const reached = g.progress >= g.amount;
    return `<div class="goal ${reached ? 'reached' : ''}">
      <div class="goal-top">
        <div><small>${icon('target')}${esc(g.title)}</small><b>${kr(g.progress)} <span>av ${kr(g.amount)}</span></b></div>
        <div class="goal-pct">${pct} %</div>
      </div>
      <div class="goal-bar"><i style="width:${pct}%"></i></div>
      <div class="goal-foot">
        <span>${reached ? 'Målet är nått.' : `${kr(g.amount - g.progress)} kvar till målet`}</span>
        ${d.canSetGoal ? '<button class="btn ghost small" data-action="goal">Ändra mål</button>' : ''}
      </div>
    </div>`;
  }

  // Konfetti när målet nås. Ritas på en canvas och tas bort efteråt.
  function celebrateGoal() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { toast('Målet är nått.'); return; }
    const cv = document.createElement('canvas');
    cv.className = 'confetti';
    document.body.appendChild(cv);
    const ctx2 = cv.getContext('2d');
    const resize = () => { cv.width = innerWidth; cv.height = innerHeight; };
    resize();
    const colors = ['#1e4535', '#3e9a72', '#ded8c5', '#c9654b', '#b2bab3', '#f6f5f0'];
    const parts = Array.from({ length: 160 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 200,
      y: innerHeight * 0.35,
      vx: (Math.random() - 0.5) * 16,
      vy: -Math.random() * 16 - 6,
      r: Math.random() * 6 + 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    (function frame(t) {
      ctx2.clearRect(0, 0, cv.width, cv.height);
      for (const p of parts) {
        p.vy += 0.42; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx2.save(); ctx2.translate(p.x, p.y); ctx2.rotate(p.rot);
        ctx2.fillStyle = p.c; ctx2.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
        ctx2.restore();
      }
      if (t - start < 3200) requestAnimationFrame(frame); else cv.remove();
    })(start);
    pling();
    toast('Målet är nått.');
  }

  // =====================================================================
  // Ekonomi
  // =====================================================================
  PAGES.ekonomi = async () => {
    const [d, bud] = await Promise.all([api('GET', '/api/economy'), api('GET', '/api/budgets')]);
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
          <a class="btn secondary" href="/api/economy/export" download>${icon('download')}Excel</a>
          <a class="btn secondary" href="/ekonomirapport.html" target="_blank" rel="noopener">${icon('file')}PDF-rapport</a>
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
      <div class="panel">
        <div class="panel-head"><h3>Budget mot utfall</h3>${edit ? '<button class="btn secondary small" data-action="budget">Ändra budget</button>' : ''}</div>
        ${budgetHtml(bud.rows)}
      </div>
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
          <td>${esc(t.category)}${t.receipt_file_id ? ` <a class="tag ink" href="/api/files/${t.receipt_file_id}" target="_blank" rel="noopener">Kvitto</a>` : ''}</td>
          <td class="hide-mobile"><span>${esc(t.created_by_name || '')}</span><div class="small muted">${fmtWhen(t.created_at)}</div></td>
          <td class="right num ${t.kind === 'income' ? 'pos' : 'neg'}">${t.kind === 'income' ? '+' : '−'}${kr(t.amount)}</td>
          ${edit ? `<td class="actions"><button class="btn ghost small" data-action="remove" data-id="${t.id}">Ta bort</button></td>` : ''}
        </tr>`).join('')}</tbody></table></div>` : empty('money', 'Inga transaktioner än', 'Registrera en försäljning eller en utgift, så räknas kassan ut av sig själv.', edit ? '<button class="btn small" data-action="add" data-kind="income">Ny inkomst</button>' : '');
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
          <label class="field"><span>Beskrivning</span><input type="text" name="description" maxlength="200" placeholder="${kind === 'income' ? 'Försäljning på julmarknaden' : 'Pärlor och tråd'}"></label>
          <label class="field upload-field"><span>Kvitto (frivilligt)</span>
            <input type="file" name="receipt" accept="image/*,application/pdf" capture="environment">
            <small>Fota kvittot med mobilen eller välj en bild eller PDF. Bilder krymps automatiskt.</small></label>`,
        submit: 'Registrera',
        onSubmit: async (f, form) => {
          const fileInput = form.querySelector('input[name=receipt]');
          let receipt = null;
          if (fileInput.files[0]) receipt = (await uploadFile(fileInput.files[0], 'receipt')).id;
          await api('POST', '/api/transactions', { amount: f.amount, date: f.date, category: f.category, description: f.description, kind, receipt_file_id: receipt });
          toast(kind === 'income' ? 'Inkomsten är registrerad.' : 'Utgiften är registrerad.');
          render();
        },
      });
    };
    state.actions.budget = () => {
      const current = (kind, cat) => { const r = bud.rows.find((x) => x.kind === kind && x.category === cat); return r && r.budget ? krIn(r.budget) : ''; };
      const fields = (kind) => state.meta.categories[kind].map((cat) => `
        <label class="field budget-field"><span>${esc(cat)}</span><input type="number" min="0" step="1" inputmode="numeric" data-kind="${kind}" data-cat="${esc(cat)}" value="${current(kind, cat)}" placeholder="0"></label>`).join('');
      modal({
        title: 'Budget',
        body: `<p class="form-note">Skriv hur mycket ni räknar med att få in och lägga ut under året, i kronor. Lämna tomt för kategorier utan budget.</p>
          <h4 class="modal-sub">Inkomster</h4><div class="row">${fields('income')}</div>
          <h4 class="modal-sub">Utgifter</h4><div class="row">${fields('expense')}</div>`,
        onSubmit: async (f, form) => {
          const items = [...form.querySelectorAll('input[data-kind]')].map((i) => ({ kind: i.dataset.kind, category: i.dataset.cat, amount: i.value }));
          await api('PUT', '/api/budgets', { items });
          toast('Budgeten är sparad.');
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

  function budgetHtml(rows) {
    const withBudget = rows.filter((r) => r.budget > 0);
    if (!withBudget.length) return empty('money', 'Ingen budget än', 'Bestäm hur mycket ni räknar med att sälja och lägga ut, så ser ni hur ni ligger till.', can('economy.edit') ? '<button class="btn small" data-action="budget">Gör en budget</button>' : '');
    const totals = { income: [0, 0], expense: [0, 0] };
    for (const r of withBudget) { totals[r.kind][0] += r.budget; totals[r.kind][1] += r.actual; }
    const row = (r) => {
      const pct = Math.round((r.actual / r.budget) * 100);
      const over = r.kind === 'expense' ? r.actual > r.budget : r.actual >= r.budget;
      const tone = r.kind === 'expense' ? (over ? 'red' : 'green') : (over ? 'green' : '');
      return `<div class="budget-row">
        <div class="budget-top"><span>${esc(r.category)} <span class="tag">${r.kind === 'income' ? 'Inkomst' : 'Utgift'}</span></span>
          <span class="num"><b>${kr(r.actual)}</b> <span class="muted">av ${kr(r.budget)}</span></span></div>
        <div class="bar ${tone}"><i style="width:${Math.min(100, Math.max(2, pct))}%"></i></div>
        <div class="budget-note ${r.kind === 'expense' && over ? 'neg' : ''}">${pct} %${r.kind === 'expense' && over ? `, ${kr(r.actual - r.budget)} över budget` : r.kind === 'income' && !over ? `, ${kr(r.budget - r.actual)} kvar till målet` : ''}</div>
      </div>`;
    };
    return `<div class="budget-sum">
        <div><small>Budgeterat resultat</small><b>${kr(totals.income[0] - totals.expense[0])}</b></div>
        <div><small>Resultat hittills</small><b>${kr(totals.income[1] - totals.expense[1])}</b></div>
      </div>
      <div class="panel-body budget-list">${withBudget.map(row).join('')}</div>`;
  }

  // Laddar upp en fil. Stora bilder krymps först så att det går snabbt även på mobilen.
  async function shrinkImage(file) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * scale);
    cv.height = Math.round(bmp.height * scale);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise((resolve) => cv.toBlob(resolve, 'image/jpeg', 0.82));
  }
  async function uploadFile(file, kind) {
    let blob = file;
    let type = file.type || 'application/octet-stream';
    let name = file.name || 'fil';
    if (/^image\/(jpeg|png|webp)$/.test(type) && file.size > 400 * 1024) {
      try { blob = await shrinkImage(file); type = 'image/jpeg'; name = name.replace(/\.\w+$/, '') + '.jpg'; } catch { blob = file; }
    }
    if (blob.size > 10 * 1024 * 1024) throw new Error('Filen är för stor. Max 10 MB.');
    const res = await fetch(`/api/files?kind=${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(name), 'X-Samvo-Upload': '1' },
      body: blob,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Uppladdningen misslyckades.');
    return data;
  }

  // Inställningar som sparas i webbläsaren (ljud, notiser, tema).
  function pref(key, fallback) {
    try { const v = localStorage.getItem(`samvo-${key}`); return v === null ? fallback : v === '1'; } catch { return fallback; }
  }
  function setPref(key, value) { try { localStorage.setItem(`samvo-${key}`, value ? '1' : '0'); } catch { /* privat läge */ } }

  // Ett kort "pling" när en försäljning registreras. Skapas i webbläsaren, ingen ljudfil behövs.
  function pling() {
    if (!pref('sound', true)) return;
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const t = ac.currentTime;
      [[987.8, 0], [1318.5, 0.09]].forEach(([freq, delay]) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t + delay);
        g.gain.exponentialRampToValueAtTime(0.16, t + delay + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.4);
        o.connect(g).connect(ac.destination);
        o.start(t + delay);
        o.stop(t + delay + 0.45);
      });
      setTimeout(() => ac.close(), 900);
    } catch { /* ljud stöds inte */ }
  }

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
        <label class="check"><input type="checkbox" name="toEconomy" checked> <span>Registrera betalningen som inkomst i ekonomin</span></label>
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
        const res = await api('POST', '/api/sales', {
          productId: Number(f.productId), qty: Number(f.qty), unitPrice: f.unitPrice, received: f.received,
          method: f.method, date: f.date, toEconomy: form.toEconomy.checked,
        });
        pling();
        toast('Försäljningen är registrerad.');
        if (res && res.goalReached) celebrateGoal();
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
            : empty('box', 'Inga produkter än', 'Lägg in det ni säljer, med pris och hur många ni har i lager.', can('products.edit') ? '<button class="btn small" data-action="new">Lägg till produkt</button>' : '')}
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
            </li>`).join('')}</ul>` : empty('calendar', 'Inget inbokat framåt', 'Klicka på en dag i kalendern för att boka något.')}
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

  function celebrate(el) {
    if (!el) return;
    el.classList.add('celebrate');
    el.insertAdjacentHTML('beforeend', '<svg class="done-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27l7 7 15-16"/></svg>');
    setTimeout(() => { el.classList.remove('celebrate'); const s = el.querySelector('.done-check'); if (s) s.remove(); }, 1600);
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
            <div class="column-body">${list.map(card).join('') || '<div class="column-empty">Inga uppgifter</div>'}</div></div>`;
        }).join('')}
      </div>`;

    view.querySelectorAll('select[data-status]').forEach((s) => {
      s.addEventListener('click', (ev) => ev.stopPropagation());
      s.addEventListener('change', async () => {
        try {
          await api('PUT', `/api/tasks/${s.dataset.status}`, { status: s.value, statusOnly: true });
          const doneNow = s.value === 'done';
          const id = s.dataset.status;
          toast(doneNow ? 'Uppgiften är markerad som klar.' : `Status: ${STATUS[s.value]}.`);
          await render();
          if (doneNow) celebrate(view.querySelector(`.card[data-id="${id}"]`));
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
  // Meddelanden: gruppchatt och privata meddelanden
  // =====================================================================
  const isImage = (mime) => /^image\//.test(mime || '');
  const fmtSize = (b) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);

  PAGES.meddelanden = async (route) => {
    const overview = await api('GET', '/api/chat');
    const current = route.query.get('med') || state.chatWith || 'group';
    state.chatWith = overview.channels.some((ch) => ch.with === current) ? current : 'group';
    const active = overview.channels.find((ch) => ch.with === state.chatWith);
    const preview = (ch) => {
      if (!ch.last) return 'Inga meddelanden än';
      const who = ch.group && ch.last.name ? `${ch.last.name.split(' ')[0]}: ` : '';
      return `${who}${ch.last.body || (ch.last.file_id ? 'Skickade en fil' : '')}`;
    };

    view.innerHTML = `
      <div class="page-head"><div><h2>Meddelanden</h2><p>Gruppchatt för hela företaget och privata meddelanden.</p></div></div>
      <div class="chat ${route.query.get('med') ? 'show-thread' : ''}">
        <aside class="chat-list">
          ${overview.channels.map((ch) => `
            <button type="button" class="chat-item ${ch.with === state.chatWith ? 'on' : ''}" data-action="openChat" data-with="${esc(ch.with)}">
              <span class="avatar ${ch.group ? 'group' : avClass(ch.name)}">${ch.group ? icon('users') : esc(initials(ch.name))}</span>
              <span class="chat-item-text"><b>${ch.group ? 'Gruppchatt' : esc(ch.name)}</b><small>${esc(preview(ch))}</small></span>
              ${ch.unread ? `<span class="badge">${ch.unread}</span>` : ''}
            </button>`).join('')}
        </aside>
        <section class="chat-thread">
          <header class="chat-head">
            <button type="button" class="btn ghost small chat-back" data-action="chatBack">&larr;</button>
            <span class="avatar ${active.group ? 'group' : avClass(active.name)}">${active.group ? icon('users') : esc(initials(active.name))}</span>
            <div><b>${active.group ? `Gruppchatt, ${esc(active.name)}` : esc(active.name)}</b><small>${active.group ? 'Alla medlemmar ser meddelandena' : 'Bara ni två ser meddelandena'}</small></div>
          </header>
          <div class="chat-messages" id="chat-messages"><div class="panel-empty">Laddar...</div></div>
          <form class="chat-compose" id="chat-form" autocomplete="off">
            <label class="btn ghost chat-attach" title="Bifoga bild eller fil">${icon('clip')}<input type="file" id="chat-file" accept="image/*,application/pdf,.docx,.xlsx,.pptx,.txt,.csv" hidden></label>
            <input type="text" name="body" id="chat-input" maxlength="2000" placeholder="Skriv ett meddelande..." aria-label="Meddelande">
            <button class="btn" type="submit" aria-label="Skicka">${icon('send')}</button>
          </form>
          <div class="chat-file-chip" id="chat-file-chip" hidden></div>
        </section>
      </div>`;

    const box = $('#chat-messages');
    let lastId = 0;
    let lastDay = '';
    let pendingFile = null;
    const bubble = (m) => {
      const mine = m.user_id === state.me.user.id;
      const day = m.created_at.slice(0, 10);
      let sep = '';
      if (day !== lastDay) { lastDay = day; sep = `<div class="chat-day">${cap(new Date(m.created_at).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>`; }
      const file = m.file ? (isImage(m.file.mime)
        ? `<a href="/api/files/${m.file.id}" target="_blank" rel="noopener"><img class="chat-img" src="/api/files/${m.file.id}" alt="${esc(m.file.name)}" loading="lazy"></a>`
        : `<a class="chat-file" href="/api/files/${m.file.id}?download=1">${icon('file')}<span>${esc(m.file.name)}<small>${fmtSize(m.file.size)}</small></span></a>`) : '';
      return `${sep}<div class="msg ${mine ? 'mine' : ''}" data-id="${m.id}">
        ${mine ? '' : `<span class="avatar small ${avClass(m.name)}">${esc(initials(m.name))}</span>`}
        <div class="msg-body">
          ${mine || !active.group ? '' : `<b class="msg-name">${esc(m.name || '')}</b>`}
          ${file}${m.body ? `<p>${esc(m.body)}</p>` : ''}
          <time>${new Date(m.created_at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}${mine ? ` <button type="button" class="msg-del" data-action="delMsg" data-id="${m.id}" title="Ta bort">Ta bort</button>` : ''}</time>
        </div>
      </div>`;
    };
    async function load(initial) {
      const d = await api('GET', `/api/chat/messages?with=${encodeURIComponent(state.chatWith)}${initial ? '' : `&after=${lastId}`}`);
      if (initial) {
        box.innerHTML = d.messages.length ? '' : empty('chat', 'Inga meddelanden än', active.group ? 'Skriv det första meddelandet till gruppen.' : `Det här är början på din konversation med ${esc(active.name)}.`);
      }
      if (!d.messages.length) return;
      if (box.querySelector('.panel-empty')) box.innerHTML = '';
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
      box.insertAdjacentHTML('beforeend', d.messages.map(bubble).join(''));
      lastId = d.messages[d.messages.length - 1].id;
      if (initial || nearBottom) box.scrollTop = box.scrollHeight;
      if (!initial) loadNotifs();
    }
    await load(true);
    // Ett nytt meddelande syns hos de andra inom några sekunder.
    state.timer = setInterval(() => { if (!document.hidden) load(false).catch(() => {}); }, 4000);
    loadNotifs();

    const form = $('#chat-form');
    const input = $('#chat-input');
    const chip = $('#chat-file-chip');
    $('#chat-file').addEventListener('change', (ev) => {
      pendingFile = ev.target.files[0] || null;
      chip.hidden = !pendingFile;
      if (pendingFile) chip.innerHTML = `${icon('clip')}<span>${esc(pendingFile.name)}</span><button type="button" class="btn ghost small" id="chat-file-remove">Ta bort</button>`;
      input.focus();
    });
    chip.addEventListener('click', (ev) => {
      if (ev.target.id === 'chat-file-remove') { pendingFile = null; $('#chat-file').value = ''; chip.hidden = true; }
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = input.value.trim();
      if (!body && !pendingFile) return;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        let fileId = null;
        if (pendingFile) fileId = (await uploadFile(pendingFile, 'chat')).id;
        await api('POST', '/api/chat/messages', { with: state.chatWith, body, file_id: fileId });
        input.value = '';
        pendingFile = null;
        $('#chat-file').value = '';
        chip.hidden = true;
        await load(false);
        box.scrollTop = box.scrollHeight;
      } catch (e) { toast(e.message, true); } finally { btn.disabled = false; input.focus(); }
    });
    if (window.matchMedia('(min-width: 861px)').matches) input.focus();

    state.actions.openChat = (el) => { state.chatWith = el.dataset.with; location.hash = `#/meddelanden?med=${el.dataset.with}`; };
    state.actions.chatBack = () => { location.hash = '#/meddelanden'; view.querySelector('.chat').classList.remove('show-thread'); };
    state.actions.delMsg = async (el) => {
      if (!(await confirmBox('Ta bort meddelande', 'Ta bort meddelandet för alla?', 'Ta bort'))) return;
      await api('DELETE', `/api/chat/messages/${el.dataset.id}`);
      const m = box.querySelector(`.msg[data-id="${el.dataset.id}"]`);
      if (m) m.remove();
    };
  };

  // =====================================================================
  // Dokument: mappar och filer
  // =====================================================================
  const PERM_LABEL = {
    '': 'Alla medlemmar',
    'economy.view': 'De som ser ekonomin',
    'products.view': 'De som ser produkter',
    'members.manage': 'De som hanterar medlemmar',
    'documents.manage': 'De som hanterar dokument',
  };
  const docIcon = (mime) => (isImage(mime) ? 'Bild' : mime === 'application/pdf' ? 'PDF' : /word/.test(mime) ? 'Word' : /sheet/.test(mime) ? 'Excel' : /presentation/.test(mime) ? 'PowerPoint' : 'Fil');

  PAGES.dokument = async () => {
    const d = await api('GET', '/api/documents');
    const manage = can('documents.manage');
    if (!d.folders.some((f) => f.id === state.folderId)) state.folderId = d.folders.length ? d.folders[0].id : null;
    const folder = d.folders.find((f) => f.id === state.folderId);

    view.innerHTML = `
      <div class="page-head">
        <div><h2>Dokument</h2><p>Avtal, protokoll, presentationer och andra viktiga filer.</p></div>
        <div class="actions">
          ${manage ? '<button class="btn secondary" data-action="newFolder">Ny mapp</button>' : ''}
          ${d.folders.length ? `<button class="btn" data-action="upload">${icon('download')}Ladda upp</button>` : ''}
        </div>
      </div>
      <div class="docs">
        <aside class="folder-list">
          ${d.folders.map((f) => `
            <button type="button" class="folder ${f.id === state.folderId ? 'on' : ''}" data-action="openFolder" data-id="${f.id}">
              ${icon('folder')}<span><b>${esc(f.name)}</b><small>${f.documents.length} ${f.documents.length === 1 ? 'fil' : 'filer'}${f.required_perm ? `, ${esc(PERM_LABEL[f.required_perm])}` : ''}</small></span>
            </button>`).join('') || '<div class="panel-empty">Inga mappar.</div>'}
        </aside>
        <section class="panel doc-panel">
          ${folder ? `
            <div class="panel-head">
              <div><h3>${esc(folder.name)}</h3><small class="muted">Synlig för: ${esc(PERM_LABEL[folder.required_perm || ''])}</small></div>
              ${manage ? `<div style="display:flex;gap:6px"><button class="btn ghost small" data-action="editFolder">Ändra</button><button class="btn ghost small" data-action="deleteFolder">Ta bort</button></div>` : ''}
            </div>
            ${folder.documents.length ? `<ul class="list doc-list">${folder.documents.map((doc) => `
              <li>
                <a class="doc-main" href="/api/files/${doc.file_id}" target="_blank" rel="noopener">
                  <span class="doc-type">${docIcon(doc.mime)}</span>
                  <span class="main-text"><strong>${esc(doc.title)}</strong><span>${esc(doc.uploaded_by_name || '')}, ${fmtWhen(doc.created_at)}, ${fmtSize(doc.size)}</span></span>
                </a>
                <span class="doc-actions">
                  <a class="btn ghost small" href="/api/files/${doc.file_id}?download=1" title="Ladda ner">${icon('download')}</a>
                  ${doc.uploaded_by === state.me.user.id || manage ? `<button class="btn ghost small" data-action="deleteDoc" data-id="${doc.id}">Ta bort</button>` : ''}
                </span>
              </li>`).join('')}</ul>`
              : empty('folder', 'Mappen är tom', 'Ladda upp avtal, protokoll eller annat som gruppen behöver.', '<button class="btn small" data-action="upload">Ladda upp</button>')}` : '<div class="panel-empty">Välj en mapp.</div>'}
        </section>
      </div>`;

    const folderForm = (f) => `
      <label class="field"><span>Mappnamn</span><input type="text" name="name" maxlength="60" value="${esc(f ? f.name : '')}" required></label>
      <label class="field"><span>Vem ser mappen?</span><select name="required_perm">${options(Object.entries(PERM_LABEL).filter(([k]) => !k || can(k)), f ? (f.required_perm || '') : '')}</select></label>`;

    state.actions.openFolder = (el) => { state.folderId = Number(el.dataset.id); render(); };
    state.actions.upload = () => modal({
      title: 'Ladda upp dokument',
      body: `
        <label class="field"><span>Mapp</span><select name="folder_id">${options(d.folders.map((f) => [f.id, f.name]), state.folderId)}</select></label>
        <label class="field"><span>Fil</span><input type="file" name="file" accept="image/*,application/pdf,.docx,.xlsx,.pptx,.txt,.csv" required><small>Bild, PDF, Word, Excel, PowerPoint eller text. Max 10 MB.</small></label>
        <label class="field"><span>Titel (frivilligt)</span><input type="text" name="title" maxlength="120" placeholder="Till exempel Mötesprotokoll 15 december"></label>`,
      submit: 'Ladda upp',
      onSubmit: async (f, form) => {
        const fileEl = form.querySelector('input[type=file]');
        if (!fileEl.files[0]) throw new Error('Välj en fil.');
        const up = await uploadFile(fileEl.files[0], 'document');
        await api('POST', '/api/documents', { folder_id: Number(f.folder_id), file_id: up.id, title: f.title || up.name });
        state.folderId = Number(f.folder_id);
        toast('Dokumentet är uppladdat.');
        render();
      },
    });
    state.actions.newFolder = () => modal({
      title: 'Ny mapp',
      body: folderForm(null),
      onSubmit: async (f) => { await api('POST', '/api/folders', f); toast('Mappen är skapad.'); render(); },
    });
    state.actions.editFolder = () => modal({
      title: `Ändra ${folder.name}`,
      body: folderForm(folder),
      onSubmit: async (f) => { await api('PUT', `/api/folders/${folder.id}`, f); toast('Mappen är sparad.'); render(); },
    });
    state.actions.deleteFolder = async () => {
      if (!(await confirmBox('Ta bort mapp', `Ta bort mappen ${esc(folder.name)} och alla ${folder.documents.length} filer i den? Det går inte att ångra.`, 'Ta bort'))) return;
      await api('DELETE', `/api/folders/${folder.id}`);
      state.folderId = null;
      toast('Mappen är borttagen.');
      render();
    };
    state.actions.deleteDoc = async (el) => {
      const doc = folder.documents.find((x) => x.id === Number(el.dataset.id));
      if (!(await confirmBox('Ta bort dokument', `Ta bort ${esc(doc.title)}?`, 'Ta bort'))) return;
      await api('DELETE', `/api/documents/${doc.id}`);
      toast('Dokumentet är borttaget.');
      render();
    };
  };

  // =====================================================================
  // Sälj: snabbförsäljning, gjord för mobilen i montern
  // =====================================================================
  PAGES.salj = async () => {
    const d = await api('GET', '/api/products');
    const products = d.products;
    const sel = { product: null, qty: 1, method: 'Swish' };

    const draw = () => {
      const p = products.find((x) => x.id === sel.product);
      const total = p ? p.price * sel.qty : 0;
      view.innerHTML = `
        <div class="page-head"><div><h2>Sälj</h2><p>Tryck på det kunden köper. Lagret och kassan uppdateras direkt.</p></div></div>
        ${products.length ? `
        <div class="qs-grid">${products.map((x) => `
          <button type="button" class="qs-tile ${x.id === sel.product ? 'on' : ''}" data-action="qsPick" data-id="${x.id}" ${x.stock < 1 ? 'disabled' : ''}>
            <b>${esc(x.name)}</b>
            <span class="qs-price">${kr(x.price)}</span>
            <small>${x.stock < 1 ? 'Slut i lager' : `${x.stock} st kvar`}</small>
          </button>`).join('')}</div>
        <div class="qs-bar ${p ? 'show' : ''}">
          ${p ? `
            <div class="qs-row">
              <div class="qs-what"><b>${esc(p.name)}</b><small>${kr(p.price)} st</small></div>
              <div class="qs-qty">
                <button type="button" data-action="qsQty" data-d="-1" aria-label="Färre" ${sel.qty <= 1 ? 'disabled' : ''}>&minus;</button>
                <b>${sel.qty}</b>
                <button type="button" data-action="qsQty" data-d="1" aria-label="Fler" ${sel.qty >= p.stock ? 'disabled' : ''}>+</button>
              </div>
            </div>
            <div class="qs-methods">${['Swish', 'Kontant', 'Kort'].map((m) => `<button type="button" class="${sel.method === m ? 'on' : ''}" data-action="qsMethod" data-m="${m}">${m}</button>`).join('')}</div>
            <button type="button" class="btn large wide qs-go" data-action="qsSell">Sälj för ${kr(total)}</button>` : ''}
        </div>` : empty('box', 'Inga produkter att sälja', 'Lägg in era produkter först, med pris och lagersaldo.', can('products.edit') ? '<a class="btn small" href="#/produkter">Lägg till produkter</a>' : '')}`;
    };
    draw();

    state.actions.qsPick = (el) => { sel.product = Number(el.dataset.id); sel.qty = 1; draw(); };
    state.actions.qsQty = (el) => { sel.qty = Math.max(1, sel.qty + Number(el.dataset.d)); draw(); };
    state.actions.qsMethod = (el) => { sel.method = el.dataset.m; draw(); };
    state.actions.qsSell = async (el) => {
      const p = products.find((x) => x.id === sel.product);
      el.disabled = true;
      try {
        const res = await api('POST', '/api/sales', { productId: p.id, qty: sel.qty, method: sel.method, toEconomy: true });
        pling();
        p.stock -= sel.qty;
        toast(`Sålt: ${sel.qty} st ${p.name} för ${kr(p.price * sel.qty)}.`);
        sel.product = null;
        sel.qty = 1;
        draw();
        const tile = view.querySelector(`.qs-tile[data-id="${p.id}"]`);
        if (tile) { tile.classList.add('sold'); setTimeout(() => tile.classList.remove('sold'), 700); }
        if (res.goalReached) celebrateGoal();
      } catch (e) {
        toast(e.message, true);
        el.disabled = false;
      }
    };
  };

  // =====================================================================
  // Inställningar
  // =====================================================================
  PAGES.installningar = async () => {
    const [c, , sess] = await Promise.all([api('GET', '/api/company'), loadMembers(), api('GET', '/api/account/sessions')]);
    const sessions = sess.sessions;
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
            <div class="panel-head"><h3>Utseende och ljud</h3></div>
            <div class="panel-body">
              <div class="setting-row"><div><b>Tema</b><small>Mörkt läge är skönare för ögonen på kvällen.</small></div>
                <div class="filters">${[['light', 'Ljust'], ['dark', 'Mörkt'], ['system', 'Som datorn']].map(([v, l]) => `<button data-action="theme" data-v="${v}" class="${themePref() === v ? 'active' : ''}">${l}</button>`).join('')}</div></div>
              <div class="setting-row"><div><b>Ljud</b><small>Ett litet pling när en försäljning registreras.</small></div>
                <label class="switch"><input type="checkbox" data-pref="sound" ${pref('sound', true) ? 'checked' : ''}><span></span></label></div>
              <div class="setting-row"><div><b>Notiser på enheten</b><small>Visas på datorn eller mobilen när appen är öppen eller ligger i bakgrunden.</small></div>
                <label class="switch"><input type="checkbox" data-pref="notify" ${pref('notify', false) && 'Notification' in window && Notification.permission === 'granted' ? 'checked' : ''}><span></span></label></div>
              <div class="setting-row"><div><b>Viloläge</b><small>Visar en lugn helskärm med Samvo-loggan, till exempel på datorn i montern när ingen använder den.</small></div>
                <button class="btn small" data-action="rest">Sätt i viloläge</button></div>
              <div class="setting-row" id="install-row" ${state.installPrompt ? '' : 'hidden'}><div><b>Installera Samvo som app</b><small>Lägg Samvo på hemskärmen eller i startmenyn, utan App Store.</small></div>
                <button class="btn small" data-action="install">Installera</button></div>
              ${state.installPrompt ? '' : '<p class="small muted install-tip">På iPhone: tryck på dela-knappen i Safari och välj "Lägg till på hemskärmen". På Android och dator: öppna webbläsarens meny och välj "Installera app".</p>'}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Aktiva inloggningar</h3><button class="btn secondary small" data-action="logoutOthers">Logga ut på alla andra enheter</button></div>
            <ul class="list">${sessions.map((s) => `
              <li>
                <div class="main-text"><strong>${esc(s.device)}${s.current ? ' <span class="tag green">Den här enheten</span>' : ''}</strong>
                  <span>Senast aktiv ${s.lastSeen ? fmtWhen(new Date(s.lastSeen).toISOString()) : 'okänt'}${s.ip ? `, IP ${esc(s.ip)}` : ''}</span></div>
                ${s.current ? '' : `<button class="btn ghost small" data-action="endSession" data-id="${s.id}">Logga ut</button>`}
              </li>`).join('')}</ul>
            <div class="panel-body small muted">Tappat mobilen eller loggat in på en skoldator? Logga ut den enheten här. Byt också lösenord om du tror att någon annan känner till det.</div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Dina uppgifter</h3></div>
            <div class="panel-body">
              <p class="small muted" style="margin-bottom:14px">Du kan när som helst ladda ner allt Samvo har sparat om dig, eller radera ditt konto. Läs mer i <a href="/villkor.html#integritet" target="_blank" rel="noopener">integritetspolicyn</a> och <a href="/villkor.html" target="_blank" rel="noopener">villkoren</a>.</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <a class="btn secondary" href="/api/account/export" download>${icon('download')}Ladda ner mina uppgifter</a>
                <button class="btn danger" data-action="deleteAccount">Radera mitt konto</button>
              </div>
            </div>
          </div>
          ${state.me.isAdmin ? `<div class="panel"><div class="panel-body admin-link"><div><b>Administratör</b><small>Se alla företag och felrapporter på Samvo.</small></div><a class="btn" href="/admin.html">Öppna admin</a></div></div>` : ''}
          <div class="panel">
            <div class="panel-head"><h3>Omdöme</h3></div>
            <div class="panel-body">
              <p class="small muted" style="margin-bottom:14px">Skriv ett kort omdöme. Godkända omdömen kan visas på startsidan med ditt namn.</p>
              <button class="btn secondary" data-action="review">${icon('star')}Lämna ett omdöme</button>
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
    state.actions.theme = (el) => { setTheme(el.dataset.v); render(); };
    state.actions.rest = () => enterRest();
    view.querySelectorAll('input[data-pref]').forEach((inp) => inp.addEventListener('change', async () => {
      const key = inp.dataset.pref;
      if (key === 'notify' && inp.checked) {
        if (!('Notification' in window)) { toast('Den här webbläsaren stöder inte notiser.', true); inp.checked = false; return; }
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { toast('Notiser är blockerade. Tillåt dem i webbläsarens inställningar.', true); inp.checked = false; return; }
      }
      setPref(key, inp.checked);
      if (key === 'sound' && inp.checked) pling();
      toast(inp.checked ? 'Påslaget.' : 'Avstängt.');
    }));
    state.actions.install = async () => {
      if (!state.installPrompt) return;
      state.installPrompt.prompt();
      await state.installPrompt.userChoice;
      state.installPrompt = null;
      render();
    };
    state.actions.logoutOthers = async () => {
      if (!(await confirmBox('Logga ut andra enheter', 'Logga ut från alla enheter utom den här?', 'Logga ut'))) return;
      await api('POST', '/api/account/sessions/logout-others');
      toast('Du är utloggad på alla andra enheter.');
      render();
    };
    state.actions.endSession = async (el) => {
      await api('DELETE', `/api/account/sessions/${el.dataset.id}`);
      toast('Enheten är utloggad.');
      render();
    };
    state.actions.deleteAccount = () => {
      const owner = state.me.isOwner;
      const alone = state.members.length <= 1;
      modal({
        title: 'Radera mitt konto',
        body: `
          <p class="form-note">${owner && !alone ? '<strong>Du är VD.</strong> Överlåt VD-rollen till någon annan först, sedan kan du radera ditt konto.' : owner ? '<strong>Du är VD och ensam i företaget.</strong> Hela företaget, med all ekonomi, alla produkter, dokument och meddelanden, raderas för alltid.' : 'Ditt konto, dina meddelanden och inloggningar raderas. I företagets logg visas du som "Raderad användare".'}</p>
          <p class="form-note">Ladda gärna ner dina uppgifter först. Det går inte att ångra.</p>
          <label class="field"><span>Skriv ditt lösenord för att bekräfta</span><input type="password" name="password" autocomplete="current-password" required></label>`,
        submit: 'Radera för alltid',
        onSubmit: async (f) => {
          await api('POST', '/api/account/delete', { password: f.password });
          location.href = '/';
        },
      });
    };
    state.actions.review = () => modal({
      title: 'Lämna ett omdöme',
      body: `<label class="field"><span>Vad tycker du om Samvo?</span><textarea name="quote" maxlength="400" required placeholder="Till exempel vad som har blivit enklare i ert UF-företag"></textarea><small>Max 400 tecken.</small></label>
        <label class="field"><span>Din roll (frivilligt)</span><input type="text" name="role_text" maxlength="60" value="${esc((state.me.isOwner ? ['VD', ...state.me.roles] : state.me.roles)[0] || '')}"></label>
        <label class="check"><input type="checkbox" name="show_company" checked> <span>Visa företagets namn, ${esc(state.me.company.name)}</span></label>
        <p class="form-note">Omdömet visas med ditt namn, ${esc(state.me.user.name)}, när vi har godkänt det.</p>`,
      submit: 'Skicka',
      onSubmit: async (f, form) => {
        await api('POST', '/api/testimonials', { quote: f.quote, role_text: f.role_text, show_company: form.show_company.checked });
        toast('Tack. Vi läser omdömet så snart vi kan.');
      },
    });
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
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    state.installPrompt = ev;
    const row = document.getElementById('install-row');
    if (row) row.hidden = false;
  });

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
      setInterval(loadNotifs, 30000);
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    } catch (e) {
      view.innerHTML = `<div class="panel"><div class="panel-empty">${esc(e.message)}</div></div>`;
    }
  }());
})();

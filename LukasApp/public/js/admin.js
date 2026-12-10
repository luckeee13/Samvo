'use strict';
// Admin: bara konton med admin-behörighet. Servern kontrollerar det vid varje anrop.
(function () {
  const root = document.getElementById('admin');
  const userBox = document.getElementById('admin-user');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }) : '-');
  const size = (b) => `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  let tab = 'reports';
  let reportFilter = 'open';

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Något gick fel.'); e.status = res.status; throw e; }
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
  }

  function showLogin(message) {
    userBox.innerHTML = '';
    root.innerHTML = `
      <div class="admin-login">
        <h1>Admin</h1>
        <p class="muted">Logga in med ditt administratörskonto.</p>
        <form id="login" novalidate>
          <div class="form-error" ${message ? '' : 'hidden'}>${esc(message || '')}</div>
          <label class="field"><span>E-postadress</span><input type="email" name="email" autocomplete="username" required></label>
          <label class="field"><span>Lösenord</span><input type="password" name="password" autocomplete="current-password" required></label>
          <button class="btn wide large" type="submit">Logga in</button>
        </form>
      </div>`;
    document.getElementById('login').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      try {
        await api('POST', '/api/auth/login', f);
        load();
      } catch (e) { showLogin(e.message); }
    });
  }

  async function load() {
    let me;
    try { me = await api('GET', '/api/me'); } catch { showLogin(); return; }
    if (!me.isAdmin) { showLogin('Det här kontot är inte administratör.'); return; }
    userBox.innerHTML = `<span>${esc(me.user.name)}</span><button class="btn small glass" id="logout">Logga ut</button>`;
    document.getElementById('logout').onclick = async () => { await api('POST', '/api/auth/logout'); showLogin(); };
    const [ov, rep, rev] = await Promise.all([api('GET', '/api/admin/overview'), api('GET', '/api/admin/reports'), api('GET', '/api/admin/testimonials')]);
    render(ov, rep.reports, rev.testimonials);
  }

  function render(ov, reports, reviews) {
    const c = ov.counts;
    const shown = reports.filter((r) => reportFilter === 'all' || (reportFilter === 'open' ? !r.handled : r.handled));
    root.innerHTML = `
      <div class="page-head"><div><h2>Översikt</h2><p>Allt som händer på Samvo.</p></div></div>
      <div class="stats">
        <div class="stat"><div class="k">Företag</div><div class="v">${c.companies}</div><div class="d">Arbetsytor</div></div>
        <div class="stat"><div class="k">Användare</div><div class="v">${c.users}</div><div class="d">${c.members} aktiva medlemmar</div></div>
        <div class="stat"><div class="k">Öppna ärenden</div><div class="v">${c.openReports}</div><div class="d">Felrapporter att fixa</div></div>
        <div class="stat"><div class="k">Filer</div><div class="v">${c.files.n}</div><div class="d">${size(c.files.s)} lagrat</div></div>
      </div>
      <div class="filters admin-tabs">
        ${[['reports', `Felrapporter (${c.openReports})`], ['companies', `Företag (${c.companies})`], ['users', `Användare (${c.users})`], ['reviews', `Omdömen (${reviews.filter((r) => !r.approved).length} nya)`]].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`).join('')}
      </div>

      ${tab === 'reports' ? `
        <div class="panel">
          <div class="panel-head"><h3>Felrapporter och klagomål</h3>
            <div class="filters">${[['open', 'Öppna'], ['done', 'Åtgärdade'], ['all', 'Alla']].map(([k, l]) => `<button data-filter="${k}" class="${reportFilter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
          </div>
          ${shown.length ? `<ul class="list report-list">${shown.map((r) => `
            <li class="${r.handled ? 'handled' : ''}">
              <div class="report-main">
                <div class="report-top"><span class="tag ${r.kind === 'Klagomål' ? 'red' : r.kind === 'Förslag' ? 'ink' : 'amber'}">${esc(r.kind)}</span>
                  <b>Ärende ${r.id}</b><span class="muted small">${when(r.created_at)}</span></div>
                <p class="report-msg">${esc(r.message)}</p>
                <div class="small muted">
                  ${r.page ? `Gäller: ${esc(r.page)} · ` : ''}Från: ${r.user_name ? `${esc(r.user_name)}${r.company_name ? ` (${esc(r.company_name)})` : ''}` : 'Inte inloggad'}
                  ${r.email ? ` · <a href="mailto:${esc(r.email)}?subject=${encodeURIComponent(`Ang. ditt ärende ${r.id} på Samvo`)}">Svara ${esc(r.email)}</a>` : ''}
                  · ${r.emailed ? 'Mejlat till dig' : 'Inte mejlat'}
                </div>
              </div>
              <button class="btn small ${r.handled ? 'secondary' : ''}" data-handle="${r.id}" data-val="${r.handled ? 0 : 1}">${r.handled ? 'Öppna igen' : 'Markera åtgärdad'}</button>
            </li>`).join('')}</ul>` : '<div class="panel-empty">Inga ärenden här.</div>'}
        </div>` : ''}

      ${tab === 'companies' ? `
        <div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr><th>Företag</th><th>VD</th><th class="right">Medlemmar</th><th>Skapat</th><th>Senast aktivt</th></tr></thead>
          <tbody>${ov.companies.map((co) => `<tr>
            <td><b>${esc(co.name)}</b>${co.pending ? ` <span class="tag amber">${co.pending} väntar</span>` : ''}</td>
            <td>${esc(co.owner_name)}<div class="small muted">${esc(co.owner_email)}</div></td>
            <td class="right num">${co.members}</td>
            <td class="num">${when(co.created_at)}</td>
            <td class="num">${when(co.last_activity)}</td>
          </tr>`).join('') || '<tr><td colspan="5">Inga företag än.</td></tr>'}</tbody>
        </table></div></div>` : ''}

      ${tab === 'reviews' ? `
        <div class="panel">
          <div class="panel-head"><h3>Omdömen</h3><span class="small muted">Godkända omdömen visas på startsidan.</span></div>
          ${reviews.length ? `<ul class="list report-list">${reviews.map((r) => `
            <li class="${r.approved ? '' : 'pending-review'}">
              <div class="report-main">
                <div class="report-top"><span class="tag ${r.approved ? 'green' : 'amber'}">${r.approved ? 'Visas på startsidan' : 'Väntar på godkännande'}</span><b>${esc(r.author_name)}</b><span class="muted small">${esc([r.role_text, r.company_name].filter(Boolean).join(', '))} · ${when(r.created_at)}</span></div>
                <p class="report-msg">"${esc(r.quote)}"</p>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                <button class="btn small ${r.approved ? 'secondary' : ''}" data-review="${r.id}" data-val="${r.approved ? 0 : 1}">${r.approved ? 'Dölj' : 'Godkänn'}</button>
                <button class="btn small danger" data-review-del="${r.id}">Ta bort</button>
              </div>
            </li>`).join('')}</ul>` : '<div class="panel-empty">Inga omdömen än. Användare kan lämna omdömen under Inställningar i appen.</div>'}
        </div>` : ''}

      ${tab === 'users' ? `
        <div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr><th>Namn</th><th>E-post</th><th>Företag</th><th>Skapad</th></tr></thead>
          <tbody>${ov.users.map((u) => `<tr>
            <td><b>${esc(u.name)}</b>${u.is_admin ? ' <span class="tag ink">Admin</span>' : ''}</td>
            <td>${esc(u.email)}</td>
            <td>${u.company ? `${esc(u.company)}${u.status === 'pending' ? ' <span class="tag amber">Väntar</span>' : ''}` : '<span class="muted">Inget</span>'}</td>
            <td class="num">${when(u.created_at)}</td>
          </tr>`).join('')}</tbody>
        </table></div></div>` : ''}`;

    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; render(ov, reports, reviews); }));
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { reportFilter = b.dataset.filter; render(ov, reports, reviews); }));
    root.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', async () => {
      await api('PUT', `/api/admin/testimonials/${b.dataset.review}`, { approved: b.dataset.val === '1' });
      toast(b.dataset.val === '1' ? 'Omdömet visas nu på startsidan.' : 'Omdömet är dolt.');
      load();
    }));
    root.querySelectorAll('[data-review-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Ta bort omdömet för alltid?')) return;
      await api('DELETE', `/api/admin/testimonials/${b.dataset.reviewDel}`);
      toast('Omdömet är borttaget.');
      load();
    }));
    root.querySelectorAll('[data-handle]').forEach((b) => b.addEventListener('click', async () => {
      await api('PUT', `/api/admin/reports/${b.dataset.handle}`, { handled: b.dataset.val === '1' });
      toast(b.dataset.val === '1' ? 'Markerat som åtgärdat.' : 'Ärendet är öppet igen.');
      load();
    }));
  }

  load();
})();

'use strict';
// Kontosidan: logga in, skapa företag, gå med med kod, återställ lösenord.
(function () {
  const box = document.getElementById('box');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

  const TABS = [
    ['logga-in', 'Logga in'],
    ['skapa', 'Skapa företag'],
    ['ga-med', 'Gå med'],
  ];

  function tabs(active) {
    return `<div class="tabs" role="tablist">${TABS.map(([id, label]) =>
      `<button type="button" data-tab="${id}" class="${id === active ? 'active' : ''}" role="tab">${label}</button>`).join('')}</div>`;
  }

  const views = {
    'logga-in': () => `
      <h1>Logga in</h1>
      <p class="muted">Logga in med ditt personliga konto.</p>
      ${tabs('logga-in')}
      <form data-form="login" novalidate>
        <div class="form-error" hidden></div>
        <label class="field"><span>E-postadress</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Lösenord</span><input type="password" name="password" autocomplete="current-password" required></label>
        <button class="btn wide large" type="submit">Logga in</button>
      </form>
      <div class="auth-links">Glömt lösenordet? <button type="button" data-tab="aterstall">Återställ med kod</button></div>`,

    skapa: () => `
      <h1>Skapa ert företag</h1>
      <p class="muted">Du som skapar företaget blir VD och får en inbjudningskod till resten av gruppen.</p>
      ${tabs('skapa')}
      <form data-form="create" novalidate>
        <div class="form-error" hidden></div>
        <label class="field"><span>Företagsnamn</span><input type="text" name="companyName" maxlength="80" placeholder="Studio UF" required></label>
        <label class="field"><span>Ditt namn</span><input type="text" name="name" maxlength="80" autocomplete="name" required></label>
        <label class="field"><span>E-postadress</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Lösenord</span><input type="password" name="password" autocomplete="new-password" minlength="8" required><small>Minst 8 tecken. Använd inte samma lösenord som på andra sidor.</small></label>
        <div class="terms">
          <div class="terms-head"><strong>Villkor och integritetspolicy</strong><span id="terms-progress">0 %</span></div>
          <div class="terms-box" id="terms-box" tabindex="0" aria-label="Villkor och integritetspolicy"><p class="muted">Laddar villkoren...</p></div>
          <p class="terms-hint" id="terms-hint">Som VD ansvarar du för företagets arbetsyta. Skrolla igenom hela texten för att kunna godkänna.</p>
          <label class="check terms-check"><input type="checkbox" name="acceptTerms" id="accept-terms" disabled> <span>Jag har läst och godkänner användarvillkoren och integritetspolicyn, och jag förstår mitt ansvar som VD.</span></label>
        </div>
        <button class="btn wide large" type="submit" id="create-btn" disabled>Skapa företaget</button>
      </form>`,

    'ga-med': () => `
      <h1>Gå med i ett företag</h1>
      <p class="muted">Skriv in koden du fått av er VD. VD godkänner dig innan du får tillgång.</p>
      ${tabs('ga-med')}
      <form data-form="join" novalidate>
        <div class="form-error" hidden></div>
        <label class="field"><span>Inbjudningskod</span><input type="text" name="code" class="code" maxlength="30" placeholder="STUDIO-4821" autocapitalize="characters" required></label>
        <label class="field"><span>Ditt namn</span><input type="text" name="name" maxlength="80" autocomplete="name" required></label>
        <label class="field"><span>E-postadress</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Lösenord</span><input type="password" name="password" autocomplete="new-password" minlength="8" required><small>Minst 8 tecken. Du loggar sedan in med e-post och lösenord, inte med koden.</small></label>
        <label class="check terms-check"><input type="checkbox" name="acceptTerms" required> <span>Jag har läst och godkänner <a href="/villkor.html" target="_blank" rel="noopener">användarvillkoren</a> och <a href="/villkor.html#integritet" target="_blank" rel="noopener">integritetspolicyn</a>.</span></label>
        <button class="btn wide large" type="submit">Skicka förfrågan</button>
      </form>`,

    aterstall: () => `
      <h1>Återställ lösenord</h1>
      <p class="muted">Be er VD om en återställningskod under Team. Koden gäller i 24 timmar.</p>
      <form data-form="reset" novalidate>
        <div class="form-error" hidden></div>
        <label class="field"><span>E-postadress</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Återställningskod</span><input type="text" name="code" class="code" maxlength="20" placeholder="ABCD-1234" required></label>
        <label class="field"><span>Nytt lösenord</span><input type="password" name="password" autocomplete="new-password" minlength="8" required><small>Minst 8 tecken.</small></label>
        <button class="btn wide large" type="submit">Spara nytt lösenord</button>
      </form>
      <div class="auth-links"><button type="button" data-tab="logga-in">Tillbaka till inloggning</button></div>`,
  };

  function show(view) {
    box.innerHTML = (views[view] || views['logga-in'])();
    const url = new URL(location.href);
    url.searchParams.set('vy', view);
    history.replaceState(null, '', url);
    const first = box.querySelector('input');
    if (first) first.focus();
    if (view === 'skapa') setupTerms();
  }

  // VD måste skrolla igenom hela villkorstexten innan rutan går att kryssa i.
  async function setupTerms() {
    const tbox = document.getElementById('terms-box');
    const check = document.getElementById('accept-terms');
    const btn = document.getElementById('create-btn');
    const progress = document.getElementById('terms-progress');
    const hint = document.getElementById('terms-hint');
    try {
      const res = await fetch('/legal/avtal.html', { cache: 'no-cache' });
      tbox.innerHTML = await res.text();
    } catch {
      tbox.innerHTML = '<p>Villkoren kunde inte laddas. Ladda om sidan.</p>';
      return;
    }
    const update = () => {
      const max = tbox.scrollHeight - tbox.clientHeight;
      const pct = max <= 0 ? 100 : Math.min(100, Math.round((tbox.scrollTop / max) * 100));
      progress.textContent = `${pct} %`;
      if (pct >= 98 && check.disabled) {
        check.disabled = false;
        hint.textContent = 'Du har läst hela texten. Kryssa i rutan för att godkänna.';
        hint.classList.add('done');
      }
    };
    tbox.addEventListener('scroll', update, { passive: true });
    check.addEventListener('change', () => { btn.disabled = !check.checked; });
    update();
  }

  function showCreated(data) {
    box.innerHTML = `
      <h1>Företaget är skapat</h1>
      <p class="muted">${esc(data.companyName)} är klart. Dela koden med de andra i gruppen.</p>
      <div class="code-box">
        <span class="small muted">Er inbjudningskod</span>
        <span class="code">${esc(data.inviteCode)}</span>
        <span class="small muted">Du godkänner varje person innan hen får tillgång.</span>
      </div>
      <button class="btn secondary wide" type="button" data-copy="${esc(data.inviteCode)}">Kopiera koden</button>
      <div style="height:10px"></div>
      <a class="btn wide large" href="/app.html">Gå till arbetsytan</a>`;
  }

  function showPending(companyName) {
    box.innerHTML = `
      <h1>Väntar på godkännande</h1>
      <p class="muted">Din förfrågan har skickats${companyName ? ` till ${esc(companyName)}` : ''}. När VD har godkänt dig kan du börja använda Samvo.</p>
      <div class="notice muted-note">Du kan stänga sidan. Logga in igen senare med din e-post och ditt lösenord.</div>
      <button class="btn wide large" type="button" data-act="check">Kontrollera igen</button>
      <div class="auth-links">
        <button type="button" data-act="cancel">Dra tillbaka förfrågan</button> &nbsp;|&nbsp;
        <button type="button" data-act="logout">Logga ut</button>
      </div>`;
  }

  function showNoCompany(user, isAdmin) {
    box.innerHTML = `
      <h1>Hej ${esc(user.name)}</h1>
      <p class="muted">Ditt konto är inte med i något företag just nu.</p>
      ${isAdmin ? '<a class="btn wide large" href="/admin.html" style="margin-bottom:20px">Öppna admin</a>' : ''}
      ${tabs('')}
      <p class="form-note">Välj Skapa företag eller Gå med ovan. Använd samma e-post och lösenord som ditt nuvarande konto.</p>
      <div class="auth-links"><button type="button" data-act="logout">Logga ut</button></div>`;
  }

  async function check() {
    try {
      const me = await api('GET', '/api/me');
      if (me.status === 'active') { location.href = '/app.html'; return; }
      if (me.status === 'pending') { showPending(me.pendingCompany); return; }
      showNoCompany(me.user, me.isAdmin);
    } catch (e) {
      const v = new URLSearchParams(location.search).get('vy');
      show(views[v] ? v : 'logga-in');
    }
  }

  const handlers = {
    async login(f) {
      const r = await api('POST', '/api/auth/login', f);
      if (r.status === 'active') location.href = '/app.html';
      else await check();
    },
    async create(f) {
      showCreated(await api('POST', '/api/auth/register-company', { ...f, acceptTerms: f.acceptTerms === 'on' }));
    },
    async join(f) {
      if (f.acceptTerms !== 'on') throw new Error('Du måste godkänna villkoren och integritetspolicyn.');
      const r = await api('POST', '/api/auth/join', { ...f, acceptTerms: true });
      showPending(r.companyName);
    },
    async reset(f) {
      await api('POST', '/api/auth/reset', f);
      show('logga-in');
      const note = document.createElement('p');
      note.className = 'form-note';
      note.textContent = 'Lösenordet är bytt. Logga in med det nya lösenordet.';
      box.querySelector('form').prepend(note);
    },
  };

  box.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-form]');
    if (!form) return;
    ev.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('button[type=submit]');
    err.hidden = true;
    btn.disabled = true;
    try {
      await handlers[form.dataset.form](Object.fromEntries(new FormData(form)));
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    } finally {
      if (document.body.contains(btn)) btn.disabled = false;
    }
  });

  box.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-tab],[data-act],[data-copy]');
    if (!t) return;
    if (t.dataset.tab) { show(t.dataset.tab); return; }
    if (t.dataset.copy) {
      try { await navigator.clipboard.writeText(t.dataset.copy); t.textContent = 'Kopierad'; } catch { t.textContent = 'Markera och kopiera koden ovan'; }
      return;
    }
    const act = t.dataset.act;
    if (act === 'check') await check();
    if (act === 'logout') { await api('POST', '/api/auth/logout'); show('logga-in'); }
    if (act === 'cancel') { await api('POST', '/api/auth/cancel-join'); await check(); }
  });

  check();
})();

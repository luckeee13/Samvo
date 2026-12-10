'use strict';
// Utskriftsvänlig ekonomirapport. "Spara som PDF" öppnar webbläsarens utskrift där man väljer PDF.
(async function () {
  const root = document.getElementById('report');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kr = (ore) => `${(Number(ore || 0) / 100).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`;
  const get = async (url) => {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/konto.html'; throw new Error('Inte inloggad'); }
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Något gick fel.');
    return d;
  };

  document.getElementById('print-btn').addEventListener('click', () => window.print());

  try {
    const [me, eco, bud] = await Promise.all([get('/api/me'), get('/api/economy'), get('/api/budgets')]);
    document.title = `Ekonomirapport ${me.company.name}`;
    const byCat = (kind) => eco.byCategory.filter((c) => c.kind === kind);
    const budgetRows = bud.rows.filter((r) => r.budget > 0);
    const tx = [...eco.transactions].reverse();

    root.innerHTML = `
      <header class="rep-head">
        <div>
          <img src="/img/samvo-mark.png" alt="" width="36" height="36">
          <h1>Ekonomirapport</h1>
          <p>${esc(me.company.name)}</p>
        </div>
        <div class="rep-meta">
          <span>Skapad ${new Date().toLocaleString('sv-SE', { dateStyle: 'long', timeStyle: 'short' })}</span>
          <span>av ${esc(me.user.name)}</span>
        </div>
      </header>

      <section class="rep-keys">
        <div><small>Kassa</small><b>${kr(eco.balance)}</b></div>
        <div><small>Inkomster</small><b>${kr(eco.income)}</b></div>
        <div><small>Utgifter</small><b>${kr(eco.expense)}</b></div>
        <div><small>${eco.result >= 0 ? 'Vinst' : 'Förlust'}</small><b>${kr(eco.result)}</b></div>
      </section>

      <section>
        <h2>Per kategori</h2>
        <div class="rep-cols">
          <table><thead><tr><th>Inkomster</th><th class="right">Belopp</th></tr></thead>
            <tbody>${byCat('income').map((c) => `<tr><td>${esc(c.category)}</td><td class="right">${kr(c.total)}</td></tr>`).join('') || '<tr><td colspan="2">Inga inkomster</td></tr>'}</tbody></table>
          <table><thead><tr><th>Utgifter</th><th class="right">Belopp</th></tr></thead>
            <tbody>${byCat('expense').map((c) => `<tr><td>${esc(c.category)}</td><td class="right">${kr(c.total)}</td></tr>`).join('') || '<tr><td colspan="2">Inga utgifter</td></tr>'}</tbody></table>
        </div>
      </section>

      ${budgetRows.length ? `<section>
        <h2>Budget mot utfall</h2>
        <table><thead><tr><th>Kategori</th><th>Typ</th><th class="right">Budget</th><th class="right">Utfall</th><th class="right">Skillnad</th></tr></thead>
          <tbody>${budgetRows.map((r) => `<tr><td>${esc(r.category)}</td><td>${r.kind === 'income' ? 'Inkomst' : 'Utgift'}</td><td class="right">${kr(r.budget)}</td><td class="right">${kr(r.actual)}</td><td class="right">${kr(r.actual - r.budget)}</td></tr>`).join('')}</tbody></table>
      </section>` : ''}

      <section>
        <h2>Alla transaktioner</h2>
        <table class="rep-tx"><thead><tr><th>Datum</th><th>Beskrivning</th><th>Kategori</th><th>Registrerad av</th><th class="right">Belopp</th></tr></thead>
          <tbody>${tx.map((t) => `<tr><td>${t.date}</td><td>${esc(t.description || (t.kind === 'income' ? 'Inkomst' : 'Utgift'))}${t.receipt_file_id ? ' (kvitto finns)' : ''}</td><td>${esc(t.category)}</td><td>${esc(t.created_by_name || '')}</td><td class="right">${t.kind === 'income' ? '' : '−'}${kr(t.amount)}</td></tr>`).join('') || '<tr><td colspan="5">Inga transaktioner</td></tr>'}</tbody></table>
      </section>

      <footer class="rep-foot">Samvo är ett internt uppföljningssystem och ersätter inte bokföring. Stäm av siffrorna mot företagets riktiga konto och kvitton.</footer>`;
  } catch (e) {
    root.innerHTML = `<p>${esc(e.message)}</p>`;
  }
})();

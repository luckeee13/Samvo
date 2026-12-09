'use strict';
// Skickar en felrapport till servern, som sparar den och mejlar den vidare.
(function () {
  const form = document.getElementById('report-form');
  const card = document.getElementById('report-card');
  const params = new URLSearchParams(location.search);

  // Kom man från appen fyller vi i var man var.
  if (params.get('sida')) form.page.value = params.get('sida');
  const typ = { forslag: 'Förslag', klagomal: 'Klagomål', fel: 'Fel på sidan' }[params.get('typ')];
  if (typ) form.kind.value = typ;
  if (params.get('fran') === 'app') document.getElementById('back-link').href = '/app.html#/installningar';

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('button[type=submit]');
    err.hidden = true;
    btn.disabled = true;
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Något gick fel. Försök igen.');
      card.innerHTML = `
        <div class="report-done">
          <h2>Tack!</h2>
          <p>Vi har fått din rapport${data.id ? ` (ärende ${data.id})` : ''} och tittar på det så snart vi kan.</p>
          <a class="btn secondary" href="/">Till startsidan</a>
        </div>`;
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      btn.disabled = false;
    }
  });
})();

'use strict';
// Startsidan: header som byter stil vid skrollning och rollväljaren.
(function () {
  const header = document.getElementById('site-header');
  const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 40);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  runDemo(document.getElementById('demo'));
  loadTestimonials();

  // Funktionsflikar
  const ftList = document.querySelector('.ft-list');
  if (ftList) {
    ftList.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-ft]');
      if (!b) return;
      ftList.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('.ft-panel').forEach((p) => { p.hidden = p.dataset.panel !== b.dataset.ft; });
    });
  }

  const PERMS = [
    ['eco', 'Se ekonomin'],
    ['ecoEdit', 'Registrera inkomster och utgifter'],
    ['prod', 'Se produkter och lager'],
    ['prodEdit', 'Ändra produkter och lager'],
    ['sale', 'Registrera försäljning'],
    ['cal', 'Boka möten'],
    ['tasks', 'Skapa och fördela uppgifter'],
    ['members', 'Godkänna medlemmar'],
    ['roles', 'Dela ut roller och behörigheter'],
    ['log', 'Se aktivitetsloggen'],
  ];

  // Det här kan alla medlemmar, oavsett roll.
  const BASE = ['eco', 'prod', 'sale'];
  const ROLES = [
    { name: 'VD', sub: 'Företagets ägare', text: 'Den som skapar företaget. Har alltid full behörighet och är den enda som kan överlåta VD-rollen.', perms: PERMS.map((p) => p[0]) },
    { name: 'Vice VD', sub: 'Företagsledning', text: 'Har samma behörigheter som VD och kan göra allt, utom att överlåta VD-rollen.', perms: PERMS.map((p) => p[0]) },
    { name: 'Ekonomiansvarig', sub: 'Kassa och rapporter', text: 'Sköter kassan, budgeten och kvittona. Kan inte ändra lagret utan extra behörighet.', perms: [...BASE, 'ecoEdit', 'log'] },
    { name: 'Produktansvarig', sub: 'Lager och försäljning', text: 'Sköter produkter och lager. Kan inte ändra ekonomin utan extra behörighet.', perms: [...BASE, 'prodEdit'] },
    { name: 'Marknadsföring', sub: 'Kampanjer och publicering', text: 'Planerar kampanjer, publiceringsdatum och uppgifter.', perms: [...BASE, 'cal', 'tasks'] },
    { name: 'Personal och möten', sub: 'Möten och anteckningar', text: 'Bokar möten, skickar inbjudningar och skriver anteckningar.', perms: [...BASE, 'cal', 'tasks'] },
    { name: 'Medarbetare', sub: 'Grundläggande åtkomst', text: 'Ser ekonomin och lagret, registrerar försäljning och sköter sina egna uppgifter.', perms: [...BASE] },
  ];

  const list = document.getElementById('role-list');
  const card = document.getElementById('role-card');
  if (!list || !card) return;
  const icon = (id) => `<svg class="i"><use href="#i-${id}"/></svg>`;

  function show(i) {
    const r = ROLES[i];
    list.querySelectorAll('.role-btn').forEach((b, j) => {
      b.classList.toggle('on', i === j);
      b.setAttribute('aria-selected', String(i === j));
    });
    const yes = PERMS.filter(([k]) => r.perms.includes(k));
    const no = PERMS.filter(([k]) => !r.perms.includes(k));
    card.innerHTML = `
      <div class="role-card-head">
        <div><small>${r.sub}</small><h3>${r.name}</h3><p>${r.text}</p></div>
        <div class="role-count"><b>${yes.length}</b><span>av ${PERMS.length}</span></div>
      </div>
      <div class="role-meter"><i style="width:${(yes.length / PERMS.length) * 100}%"></i></div>
      <div class="role-cols">
        <div><h4>Kan</h4><ul class="can">${yes.map(([, l]) => `<li>${icon('check')}${l}</li>`).join('') || '<li class="none">Bara grundläggande åtkomst</li>'}</ul></div>
        <div><h4>Kan inte</h4><ul class="cannot">${no.map(([, l]) => `<li>${l}</li>`).join('') || '<li class="none">Inget, full behörighet</li>'}</ul></div>
      </div>
      <p class="note">VD kan dessutom tillåta eller neka enskilda behörigheter för varje person.</p>`;
  }

  list.setAttribute('role', 'tablist');
  list.innerHTML = ROLES.map((r, i) => `
    <button type="button" class="role-btn" role="tab" data-i="${i}"><span>${r.name}<small>${r.sub}</small></span><em>${r.perms.length}</em></button>`).join('');
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.role-btn');
    if (b) show(Number(b.dataset.i));
  });
  show(0);
})();

// ---------------------------------------------------------------------
// Animerad demo i appbilden: spelas upp i en loop som en kort video.
// - Pausar när demon inte syns, när fliken är dold eller när man pausar själv.
// - Klick på ett kapitel hoppar dit.
// - Går något fel startar demon om från början i stället för att stanna.
// ---------------------------------------------------------------------
function runDemo(demo) {
  if (!demo) return;
  const q = (s) => demo.querySelector(s);
  const cursor = q('[data-cursor]');
  const chapters = [...document.querySelectorAll('.chapter')];
  const toggle = document.querySelector('[data-demo-toggle]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) demo.classList.add('reduced');

  // Ungefärlig längd per kapitel i ms. Används bara för förloppslinjen.
  const LENGTHS = [2000, 6800, 4000, 5400];
  const JUMP = { jump: true };
  let inView = true;
  let userPaused = false;
  let jumpTo = null;
  let current = 0;
  let elapsed = 0;

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { inView = e.isIntersecting; }, { threshold: 0.1 }).observe(demo);
  }
  const running = () => inView && !document.hidden && !userPaused;

  function paintChapters() {
    chapters.forEach((c, j) => {
      c.classList.toggle('on', j === current);
      c.classList.toggle('past', j < current);
      const pct = j < current ? 100 : j > current ? 0 : Math.min(100, (elapsed / LENGTHS[current]) * 100);
      c.querySelector('b').style.width = `${pct}%`;
    });
  }

  const tick = () => new Promise((r) => setTimeout(r, 100));
  // All väntan går genom wait(), så att paus och kapitelhopp alltid fungerar.
  async function wait(ms) {
    let left = ms;
    while (left > 0) {
      await tick();
      if (jumpTo !== null) throw JUMP;
      if (running()) {
        left -= 100;
        elapsed += 100;
        paintChapters();
      }
    }
  }

  const fmt = (n) => n.toLocaleString('sv-SE');
  const original = {
    feed: q('[data-feed]').innerHTML,
    doing: q('[data-col-doing]').innerHTML,
    done: q('[data-col-done]').innerHTML,
  };
  const frames = new Set();
  let toastTimer = null;

  function place(x, y) { cursor.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; }
  async function moveTo(el, fx = 0.5, fy = 0.5) {
    if (!el || !el.offsetParent) return false; // dold, t.ex. sidomenyn på mobil
    const r = el.getBoundingClientRect();
    const m = demo.getBoundingClientRect();
    place(r.left - m.left + r.width * fx, r.top - m.top + r.height * fy);
    await wait(reduced ? 300 : 850);
    return true;
  }
  async function click(el) {
    cursor.classList.remove('click');
    void cursor.offsetWidth;
    cursor.classList.add('click');
    if (el) el.classList.add('press');
    try { await wait(200); } finally { if (el) el.classList.remove('press'); }
  }
  function show(name) {
    demo.querySelectorAll('.scene').forEach((s) => s.classList.toggle('on', s.dataset.scene === name));
    demo.querySelectorAll('.m-item').forEach((i) => i.classList.toggle('on', i.dataset.go === name));
  }
  async function go(name) {
    const item = q(`.m-item[data-go="${name}"]`);
    if (await moveTo(item, 0.3, 0.55)) await click(item);
    show(name);
    await wait(500);
  }
  function toast(text) {
    const t = q('[data-toast]');
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
  }
  function countUp(el, from, to, ms = 900) {
    const b = el.closest('b');
    if (b) { b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
    if (reduced) { el.textContent = fmt(to); return; }
    const start = performance.now();
    const frame = (t) => {
      const p = Math.min(1, (t - start) / ms);
      el.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frames.add(requestAnimationFrame(frame));
    };
    frames.add(requestAnimationFrame(frame));
  }
  const NEW_FEED = '<div class="m-feed new"><b>Alex</b> registrerade en försäljning, +79 kr<small>just nu</small></div>';

  // Läget i början av kapitel i, så att man kan hoppa till vilket kapitel som helst.
  function setState(i) {
    frames.forEach((id) => cancelAnimationFrame(id));
    frames.clear();
    clearTimeout(toastTimer);
    q('[data-toast]').classList.remove('on');
    q('[data-modal]').classList.remove('on');
    q('[data-feed]').innerHTML = original.feed;
    q('[data-col-doing]').innerHTML = original.doing;
    q('[data-col-done]').innerHTML = original.done;
    const sold = i >= 2;
    const counted = i >= 3;
    q('[data-arm-stock]').textContent = sold ? '19 st' : '20 st';
    q('[data-arm-sold]').textContent = sold ? '16 st' : '15 st';
    q('[data-kassa]').textContent = fmt(counted ? 4929 : 4850);
    q('[data-lager]').textContent = fmt(counted ? 125 : 126);
    q('[data-tasks]').textContent = '8';
    if (counted) {
      const feed = q('[data-feed]');
      feed.lastElementChild.remove();
      feed.insertAdjacentHTML('afterbegin', NEW_FEED.replace(' new', ''));
    }
    show(i === 2 ? 'produkter' : 'oversikt');
  }

  const CHAPTERS = [
    // 1. Översikten
    async () => { await wait(2000); },

    // 2. Registrera en försäljning
    async () => {
      await go('produkter');
      const saleBtn = q('[data-sale-btn]');
      await moveTo(saleBtn);
      await click(saleBtn);
      q('[data-modal]').classList.add('on');
      await wait(1300);
      const modalBtn = q('[data-modal-btn]');
      await moveTo(modalBtn);
      await click(modalBtn);
      q('[data-modal]').classList.remove('on');
      q('[data-arm-stock]').textContent = '19 st';
      q('[data-arm-sold]').textContent = '16 st';
      const row = q('[data-arm-row]');
      row.classList.add('flash');
      setTimeout(() => row.classList.remove('flash'), 1400);
      toast('Försäljningen är registrerad');
      await wait(1700);
    },

    // 3. Kassan och lagret uppdateras av sig själva
    async () => {
      await go('oversikt');
      countUp(q('[data-kassa]'), 4850, 4929);
      countUp(q('[data-lager]'), 126, 125, 500);
      const feed = q('[data-feed]');
      feed.lastElementChild.remove();
      feed.insertAdjacentHTML('afterbegin', NEW_FEED);
      await wait(3000);
    },

    // 4. Uppgiften blir klar
    async () => {
      await go('uppgifter');
      const card = q('[data-move-card]');
      await moveTo(card, 0.6, 0.5);
      await click(null);
      card.classList.add('lift');
      await wait(500);
      card.classList.add('gone');
      await wait(350);
      const done = q('[data-col-done]');
      done.insertBefore(card, done.querySelector('.m-task-card'));
      card.classList.remove('lift', 'gone');
      card.classList.add('done', 'arrive');
      q('[data-tasks]').textContent = '7';
      toast('Uppgiften är markerad som klar');
      await wait(2600);
    },
  ];

  function setPaused(p) {
    userPaused = p;
    if (!toggle) return;
    toggle.classList.toggle('paused', p);
    toggle.setAttribute('aria-label', p ? 'Spela demon' : 'Pausa demon');
  }
  if (toggle) toggle.addEventListener('click', () => setPaused(!userPaused));
  chapters.forEach((c, i) => c.addEventListener('click', () => { jumpTo = i; setPaused(false); }));

  (async function loop() {
    const m = demo.getBoundingClientRect();
    place(m.width * 0.6, m.height * 0.7);
    let start = 0;
    for (;;) {
      try {
        setState(start);
        for (let i = start; i < CHAPTERS.length; i++) {
          current = i;
          elapsed = 0;
          paintChapters();
          await CHAPTERS[i]();
        }
        start = 0;
      } catch (err) {
        if (err === JUMP) { start = jumpTo; jumpTo = null; continue; }
        console.error('Demon startade om efter ett fel:', err);
        start = 0;
        await tick();
      }
    }
  })();
}

// Riktiga omdömen som en admin har godkänt. Sektionen syns bara om det finns några.
async function loadTestimonials() {
  const section = document.getElementById('omdomen');
  if (!section) return;
  try {
    const res = await fetch('/api/testimonials');
    const d = await res.json();
    if (!d.testimonials || !d.testimonials.length) return;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const initials = (n) => String(n).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    document.getElementById('quotes').innerHTML = d.testimonials.map((t) => `
      <figure class="quote">
        <blockquote>${esc(t.quote)}</blockquote>
        <figcaption><span class="avatar">${esc(initials(t.author_name))}</span>
          <span><b>${esc(t.author_name)}</b><small>${esc([t.role_text, t.company_name].filter(Boolean).join(', '))}</small></span></figcaption>
      </figure>`).join('');
    section.hidden = false;
  } catch { /* inga omdömen visas */ }
}

'use strict';
// Startsidan: header som byter stil vid skrollning och rollväljaren.
(function () {
  const header = document.getElementById('site-header');
  const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 40);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  runDemo(document.getElementById('demo'));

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

  const ROLES = [
    { name: 'VD', color: 'var(--yellow)', sub: 'Företagets ägare', text: 'Den som skapar företaget. Har alltid full behörighet och kan överlåta rollen.', perms: PERMS.map((p) => p[0]) },
    { name: 'Vice VD', color: 'var(--brand)', sub: 'Företagsledning', text: 'Samordnar arbetet och har överblick över flera avdelningar.', perms: ['eco', 'prod', 'sale', 'cal', 'tasks', 'log'] },
    { name: 'Ekonomiansvarig', color: 'var(--mint)', sub: 'Kassa och rapporter', text: 'Sköter kassan. Kan inte ändra lagret utan extra behörighet.', perms: ['eco', 'ecoEdit', 'prod', 'log'] },
    { name: 'Produktansvarig', color: 'var(--coral)', sub: 'Lager och försäljning', text: 'Sköter produkter och lager. Kan inte ändra ekonomin utan extra behörighet.', perms: ['prod', 'prodEdit', 'sale'] },
    { name: 'Marknadsföring', color: 'var(--violet)', sub: 'Kampanjer och publicering', text: 'Planerar kampanjer, publiceringsdatum och uppgifter.', perms: ['prod', 'cal', 'tasks'] },
    { name: 'Personal och möten', color: '#1aa0d8', sub: 'Möten och anteckningar', text: 'Bokar möten, skickar inbjudningar och skriver anteckningar.', perms: ['cal', 'tasks'] },
    { name: 'Medarbetare', color: 'var(--faint)', sub: 'Grundläggande åtkomst', text: 'Ser gemensam information och sina egna uppgifter.', perms: ['prod'] },
  ];

  const list = document.getElementById('role-list');
  const card = document.getElementById('role-card');
  if (!list || !card) return;
  const icon = (id) => `<svg class="i"><use href="#i-${id}"/></svg>`;

  function show(i) {
    const r = ROLES[i];
    list.querySelectorAll('.role-btn').forEach((b, j) => b.classList.toggle('on', i === j));
    card.innerHTML = `
      <h3>${r.name}</h3>
      <p>${r.text}</p>
      <div class="perm-grid">${PERMS.map(([k, label]) => {
        const yes = r.perms.includes(k);
        return `<div class="${yes ? 'yes' : 'no'}">${icon(yes ? 'check' : 'x')}${label}</div>`;
      }).join('')}</div>
      <div class="note">VD kan dessutom tillåta eller neka enskilda behörigheter för varje person.</div>`;
  }

  list.innerHTML = ROLES.map((r, i) => `
    <button type="button" class="role-btn" data-i="${i}"><span>${r.name}<small>${r.sub}</small></span><span class="dot" style="background:${r.color}"></span></button>`).join('');
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.role-btn');
    if (b) show(Number(b.dataset.i));
  });
  show(0);
})();

// ---------------------------------------------------------------------
// Animerad demo i appbilden: spelas upp i en loop som en kort video.
// Pausar när demon inte syns eller fliken är dold.
// ---------------------------------------------------------------------
function runDemo(demo) {
  if (!demo) return;
  const q = (s) => demo.querySelector(s);
  const cursor = q('[data-cursor]');
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { cursor.style.display = 'none'; return; }

  let visible = true;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0.2 }).observe(demo);
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function wait(ms) {
    let left = ms;
    while (left > 0) {
      await sleep(100);
      if (visible && !document.hidden) left -= 100;
    }
  }

  const fmt = (n) => n.toLocaleString('sv-SE');
  const original = {
    feed: q('[data-feed]').innerHTML,
    doing: q('[data-col-doing]').innerHTML,
    done: q('[data-col-done]').innerHTML,
  };

  function place(x, y) { cursor.style.transform = `translate(${x}px, ${y}px)`; }
  async function moveTo(el, fx = 0.5, fy = 0.5) {
    if (!el || !el.offsetParent) return false; // dold, t.ex. sidomenyn på mobil
    const r = el.getBoundingClientRect();
    const m = demo.getBoundingClientRect();
    place(r.left - m.left + r.width * fx, r.top - m.top + r.height * fy);
    await wait(850);
    return true;
  }
  async function click(el) {
    cursor.classList.remove('click');
    void cursor.offsetWidth;
    cursor.classList.add('click');
    if (el) el.classList.add('press');
    await wait(200);
    if (el) el.classList.remove('press');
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
  let toastTimer;
  function toast(text) {
    const t = q('[data-toast]');
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
  }
  function countUp(el, from, to, ms = 900) {
    const start = performance.now();
    const b = el.closest('b');
    if (b) { b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
    (function frame(t) {
      const p = Math.min(1, (t - start) / ms);
      el.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(frame);
    })(start);
  }

  const chapters = [...document.querySelectorAll('.chapter')];
  const LENGTHS = [2000, 6500, 3800, 5200];
  function chapter(i) {
    chapters.forEach((c, j) => {
      const bar = c.querySelector('b');
      c.classList.toggle('on', j === i);
      c.classList.toggle('past', j < i);
      bar.style.transition = 'none';
      bar.style.width = j < i ? '100%' : '0';
      if (j === i) {
        void bar.offsetWidth;
        bar.style.transition = `width ${LENGTHS[i]}ms linear`;
        bar.style.width = '100%';
      }
    });
  }

  function reset() {
    q('[data-kassa]').textContent = fmt(4850);
    q('[data-lager]').textContent = fmt(126);
    q('[data-tasks]').textContent = '8';
    q('[data-arm-stock]').textContent = '20 st';
    q('[data-arm-sold]').textContent = '15 st';
    q('[data-feed]').innerHTML = original.feed;
    q('[data-col-doing]').innerHTML = original.doing;
    q('[data-col-done]').innerHTML = original.done;
    q('[data-modal]').classList.remove('on');
    show('oversikt');
  }

  (async function loop() {
    const m = demo.getBoundingClientRect();
    place(m.width * 0.6, m.height * 0.75);
    for (;;) {
      reset();
      // 1. Översikten
      chapter(0);
      await wait(2000);

      // 2. Registrera en försäljning
      chapter(1);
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

      // 3. Kassan och lagret uppdateras av sig själva
      chapter(2);
      await go('oversikt');
      countUp(q('[data-kassa]'), 4850, 4929);
      countUp(q('[data-lager]'), 126, 125, 500);
      const feed = q('[data-feed]');
      feed.lastElementChild.remove();
      feed.insertAdjacentHTML('afterbegin', '<div class="m-feed new"><b>Alex</b> registrerade en försäljning, +79 kr<small>just nu</small></div>');
      await wait(3000);

      // 4. Uppgiften blir klar
      chapter(3);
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
    }
  })();
}

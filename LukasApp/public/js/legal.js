'use strict';
// Hämtar villkoren och integritetspolicyn (en gemensam fil som också visas vid registreringen).
(async function () {
  const box = document.getElementById('legal');
  try {
    const res = await fetch('/legal/avtal.html', { cache: 'no-cache' });
    box.innerHTML = await res.text();
    if (location.hash) {
      const target = document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    }
  } catch {
    box.innerHTML = '<p>Villkoren kunde inte laddas. Försök igen.</p>';
  }
})();

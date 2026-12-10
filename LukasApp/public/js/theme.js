'use strict';
// Sätter ljust eller mörkt läge innan sidan ritas, så att den inte blinkar.
(function () {
  let pref = 'light';
  try { pref = localStorage.getItem('samvo-theme') || 'light'; } catch { /* privat läge */ }
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

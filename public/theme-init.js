// Applies the saved (or device) colour theme before the app renders, so dark-mode users do not
// see a white flash on every load. Kept as a file because the CSP forbids inline scripts.
(function () {
  var dark = false;
  try {
    var saved = localStorage.getItem('costlens_dark_mode');
    dark = saved !== null ? saved === 'true' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    dark = false;
  }
  var root = document.documentElement;
  if (dark) root.classList.add('dark');
  root.style.colorScheme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0f172a' : '#f8fafc');
})();

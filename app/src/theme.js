// Light / dark appearance. "auto" follows the phone or computer setting (prefers-color-scheme);
// "light" and "dark" force it with <html data-theme>. The choice is remembered on this device only.
// index.html applies the saved choice before the first paint, so there is no flash of the wrong theme.

export const THEME_KEY = 'iris.theme';
export const THEMES = [
  ['auto', 'Automático'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
];

export function savedTheme() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

/// Applies a mode to the page and keeps the mobile browser bar the same color as the page background.
export function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') root.dataset.theme = mode;
  else delete root.dataset.theme;
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

export function saveTheme(mode) {
  try {
    if (mode === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, mode);
  } catch {}
  applyTheme(mode);
}

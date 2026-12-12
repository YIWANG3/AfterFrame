// Apply the saved preference before the stylesheet paints.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('afterframe-site-theme'); } catch {}
  if (!['light', 'dark'].includes(preference)) preference = null;
  let button;
  const apply = () => {
    const theme = preference || (system.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll('source[data-theme-light]').forEach(source => {
      source.media = theme === 'light' ? 'all' : 'not all';
    });
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f5f5f7' : '#080809');
    if (button) {
      const zh = document.documentElement.lang.startsWith('zh');
      const label = theme === 'light' ? (zh ? '切换到深色主题' : 'Switch to dark theme') : (zh ? '切换到浅色主题' : 'Switch to light theme');
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key !== 'afterframe-site-theme' && event.key !== null) return;
    preference = ['light', 'dark'].includes(event.newValue) ? event.newValue : null;
    apply();
  });
  document.addEventListener('DOMContentLoaded', () => {
    const header = document.querySelector('header');
    if (!header) return;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-toggle';
    // Lucide's sun and moon.
    button.innerHTML = '<svg class="sun" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg><svg class="moon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg>';
    header.insertBefore(button, header.querySelector('.download'));
    button.addEventListener('click', () => {
      preference = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      try { localStorage.setItem('afterframe-site-theme', preference); } catch {}
      apply();
    });
    apply();
  });
})();

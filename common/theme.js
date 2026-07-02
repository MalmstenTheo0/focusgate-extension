// Aplica el tema (claro/oscuro) guardado en settings y lo mantiene al día
// si cambia desde otra página de la extensión.

async function apply() {
  const { settings } = await chrome.storage.local.get('settings');
  const theme = settings && settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
}

export function initTheme() {
  apply();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) apply();
  });
}

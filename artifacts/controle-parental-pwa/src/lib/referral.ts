// Código de embaixador vindo do link de indicação (?ref=CODIGO).
// Fica guardado por 60 dias neste navegador e preenche o /billing sozinho.
const KEY = 'ampara_ref';
const TTL_MS = 60 * 24 * 60 * 60 * 1000;
const CODE_RE = /^[a-zA-Z0-9_-]{3,32}$/;

export function captureReferralFromUrl(): void {
  try {
    const code = new URLSearchParams(window.location.search).get('ref');
    if (code && CODE_RE.test(code)) localStorage.setItem(KEY, JSON.stringify({ code: code.toUpperCase(), at: Date.now() }));
  } catch { /* localStorage indisponível: segue sem guardar */ }
}

export function getStoredReferral(): string {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return '';
    const { code, at } = JSON.parse(raw) as { code?: string; at?: number };
    if (!code || !CODE_RE.test(code) || !at || Date.now() - at > TTL_MS) { localStorage.removeItem(KEY); return ''; }
    return code;
  } catch { return ''; }
}

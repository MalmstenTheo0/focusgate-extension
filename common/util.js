// Utilidades compartidas: normalización de dominios/URLs y cálculo de horarios.

export function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s) return null;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = new URL(s).hostname;
    else s = new URL('http://' + s).hostname;
  } catch {
    return null;
  }
  s = s.replace(/^www\./, '');
  if (!s || !s.includes('.')) return null;
  return s;
}

export function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

export function regexEscape(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findBlockedDomain(hostname, domains) {
  const host = String(hostname || '').toLowerCase();
  return domains.find((d) => host === d || host.endsWith('.' + d)) || null;
}

// --- Horarios programados ---
// Un horario: {days: [0-6] (0 = domingo), start: 'HH:MM', end: 'HH:MM'}.
// Si end <= start, la franja cruza la medianoche.

function toMin(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function minutesOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}

export function isRuleActiveAt(rule, date) {
  if (!rule.days || !rule.days.length) return false;
  const s = toMin(rule.start);
  const e = toMin(rule.end);
  if (s === e) return false;
  const m = minutesOfDay(date);
  const day = date.getDay();
  if (s < e) return rule.days.includes(day) && m >= s && m < e;
  // Cruza medianoche: activa si arrancó hoy, o si arrancó ayer y todavía no llegó a end.
  return (rule.days.includes(day) && m >= s) || (rule.days.includes((day + 6) % 7) && m < e);
}

// Fin (timestamp) de la franja activa en este momento. Asume isRuleActiveAt true.
export function ruleWindowEnd(rule, date) {
  const s = toMin(rule.start);
  const e = toMin(rule.end);
  const end = new Date(date);
  end.setSeconds(0, 0);
  if (s < e) {
    end.setHours(Math.floor(e / 60), e % 60, 0, 0);
    return end.getTime();
  }
  if (minutesOfDay(date) >= s) end.setDate(end.getDate() + 1);
  end.setHours(Math.floor(e / 60), e % 60, 0, 0);
  return end.getTime();
}

// --- Cupo de urgencias ---

export function computeNextReset(policy, from = Date.now()) {
  if (policy === 'perSession') return 0;
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  if (policy === 'daily') {
    d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // weekly: próximo lunes a las 00:00
  const delta = (8 - d.getDay()) % 7 || 7;
  d.setDate(d.getDate() + delta);
  return d.getTime();
}

export function fmtDuration(ms) {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${m} min`;
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const days = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const pad = (n) => String(n).padStart(2, '0');
  return `${days[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

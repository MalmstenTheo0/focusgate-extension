// FocusGate — service worker (Manifest V3).
//
// Capas del bloqueo (declarativeNetRequest, main_frame solamente):
//   prioridad 1 (dinámicas)  : redirect de cada dominio bloqueado a challenge.html
//   prioridad 2 (dinámicas)  : allow de URLs exactas exceptuadas
//   prioridad 3 (de sesión)  : allow por acceso concedido (por tiempo => dominio;
//                              hasta cerrar pestaña => dominio + tabIds)
// Backstop con tabs.onUpdated para navegación SPA (cambios de URL sin request).

import { getAll, set, effectiveSettings, maxUses, CHALLENGE_TYPES, DEFAULTS } from './common/store.js';
import {
  normalizeDomain, normalizeUrl, regexEscape, findBlockedDomain,
  isRuleActiveAt, ruleWindowEnd, computeNextReset,
} from './common/util.js';

const BLOCK_ID_BASE = 1;      // reglas dinámicas de bloqueo
const EXC_ID_BASE = 1000;     // reglas dinámicas de excepción
const TAB_GRANT_SEQ_START = 100000; // ids de reglas de sesión por pestaña

const challengeUrl = () => chrome.runtime.getURL('challenge/challenge.html');

// ---------------------------------------------------------------------------
// Estado activo
// ---------------------------------------------------------------------------

function activeScheduleRules(st, now) {
  const d = new Date(now);
  return st.schedules.filter((r) => isRuleActiveAt(r, d));
}

function isScheduleActive(st, now) {
  if (st.scheduleSnoozeUntil > now) return false;
  return activeScheduleRules(st, now).length > 0;
}

function isBlockingActive(st, now) {
  const manual = !!(st.session && st.session.endsAt > now);
  return manual || st.alwaysOn || isScheduleActive(st, now);
}

// ---------------------------------------------------------------------------
// Reglas declarativeNetRequest
// ---------------------------------------------------------------------------

function blockRule(id, domain) {
  return {
    id,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: { regexSubstitution: challengeUrl() + '?target=\\0' },
    },
    condition: {
      regexFilter: `^https?://([^/:]+\\.)?${regexEscape(domain)}(:[0-9]+)?(/.*)?$`,
      isUrlFilterCaseSensitive: false,
      resourceTypes: ['main_frame'],
    },
  };
}

function exceptionRule(id, url) {
  return {
    id,
    priority: 2,
    action: { type: 'allow' },
    condition: {
      regexFilter: `^${regexEscape(url)}$`,
      isUrlFilterCaseSensitive: true,
      resourceTypes: ['main_frame'],
    },
  };
}

function grantRule(id, domain, tabId = null) {
  return {
    id,
    priority: 3,
    action: { type: 'allow' },
    condition: {
      requestDomains: [domain],
      resourceTypes: ['main_frame'],
      ...(tabId != null ? { tabIds: [tabId] } : {}),
    },
  };
}

async function syncDynamicRules(st, active) {
  const desired = [];
  if (active) {
    st.blockedDomains.forEach((d, i) => desired.push(blockRule(BLOCK_ID_BASE + i, d)));
    st.allowedUrls.forEach((u, i) => desired.push(exceptionRule(EXC_ID_BASE + i, u)));
  }
  const fp = JSON.stringify(desired);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  if (fp === st.ruleFp && existing.length === desired.length) return;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules: desired,
  });
  await set({ ruleFp: fp });
}

async function getTabGrants() {
  const { tabGrants } = await chrome.storage.session.get({ tabGrants: [] });
  return tabGrants;
}

// Reconcilia las reglas de sesión con los grants registrados (repone reglas
// tras un reinicio del navegador y limpia huérfanas).
async function syncGrantRules(st) {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  const ids = new Set(rules.map((r) => r.id));
  const tabGrants = await getTabGrants();
  const add = [];
  for (const [domain, g] of Object.entries(st.timedGrants)) {
    if (!ids.has(g.ruleId)) add.push(grantRule(g.ruleId, domain));
  }
  const valid = new Set([
    ...Object.values(st.timedGrants).map((g) => g.ruleId),
    ...tabGrants.map((g) => g.ruleId),
  ]);
  const remove = rules.filter((r) => !valid.has(r.id)).map((r) => r.id);
  if (add.length || remove.length) {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: add, removeRuleIds: remove });
  }
}

// ---------------------------------------------------------------------------
// Backstop de navegación (SPA / pestañas ya abiertas)
// ---------------------------------------------------------------------------

function shouldIntercept(url, tabId, st, tabGrants, now) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  const domain = findBlockedDomain(u.hostname, st.blockedDomains);
  if (!domain) return false;
  if (st.allowedUrls.includes(url.split('#')[0])) return false;
  const tg = st.timedGrants[domain];
  if (tg && tg.expiresAt > now) return false;
  if (tabGrants.some((g) => g.tabId === tabId && g.domain === domain)) return false;
  return true;
}

async function sweepTabs(st) {
  const now = Date.now();
  const tabGrants = await getTabGrants();
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  for (const tab of tabs) {
    if (tab.url && shouldIntercept(tab.url, tab.id, st, tabGrants, now)) {
      chrome.tabs.update(tab.id, { url: challengeUrl() + '?target=' + tab.url }).catch(() => {});
    }
  }
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url || !/^https?:/.test(info.url)) return;
  try {
    const st = await getAll();
    const now = Date.now();
    if (!isBlockingActive(st, now)) return;
    const tabGrants = await getTabGrants();
    if (shouldIntercept(info.url, tabId, st, tabGrants, now)) {
      await chrome.tabs.update(tabId, { url: challengeUrl() + '?target=' + info.url });
    }
  } catch (e) {
    console.error('FocusGate onUpdated', e);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  try {
    const tabGrants = await getTabGrants();
    const mine = tabGrants.filter((g) => g.tabId === tabId);
    if (!mine.length) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: mine.map((g) => g.ruleId),
    });
    await chrome.storage.session.set({ tabGrants: tabGrants.filter((g) => g.tabId !== tabId) });
  } catch (e) {
    console.error('FocusGate onRemoved', e);
  }
});

// ---------------------------------------------------------------------------
// Evaluación central: expira sesiones/grants/cupo, contabiliza ventanas de
// horario y reconstruye las reglas. Se llama ante cualquier cambio relevante.
// ---------------------------------------------------------------------------

async function evaluate() {
  const now = Date.now();
  const st = await getAll();
  const dirty = {};

  // Fin natural de la sesión manual (por alarma o red de seguridad).
  if (st.session && st.session.endsAt <= now) {
    st.stats.sessionsCompleted++;
    st.stats.totalFocusMs += st.session.endsAt - st.session.startedAt;
    st.session = null;
    dirty.session = null;
    dirty.stats = st.stats;
    chrome.alarms.clear('sessionEnd');
  }

  // Recarga del cupo de urgencias.
  const quotaPolicy = effectiveSettings(st.settings).quotaPolicy;
  if (quotaPolicy !== 'perSession' && !st.quota.nextResetAt) {
    st.quota.nextResetAt = computeNextReset(quotaPolicy, now);
    dirty.quota = st.quota;
  }
  if (st.quota.nextResetAt && st.quota.nextResetAt <= now) {
    st.quota = { remaining: maxUses(st.settings), nextResetAt: computeNextReset(quotaPolicy, now) };
    dirty.quota = st.quota;
  }
  await chrome.alarms.clear('quotaReset');
  if (st.quota.nextResetAt) chrome.alarms.create('quotaReset', { when: st.quota.nextResetAt });

  // Autocuración: si el modo siempre activo corre sin ancla de tiempo
  // (estado anterior a esta versión), se ancla ahora.
  if (st.alwaysOn && !st.alwaysOnSince) {
    st.alwaysOnSince = now;
    dirty.alwaysOnSince = now;
  }

  // Vencimiento del snooze de horario (tras cancelar una franja).
  if (st.scheduleSnoozeUntil && st.scheduleSnoozeUntil <= now) {
    st.scheduleSnoozeUntil = 0;
    dirty.scheduleSnoozeUntil = 0;
  }

  // Transiciones de la ventana de horario (para estadísticas).
  const schedActive = isScheduleActive(st, now);
  if (schedActive) {
    const end = Math.max(...activeScheduleRules(st, now).map((r) => ruleWindowEnd(r, new Date(now))));
    if (!st.scheduleWindow) st.scheduleWindow = { since: now, end };
    else st.scheduleWindow.end = Math.max(st.scheduleWindow.end, end);
    dirty.scheduleWindow = st.scheduleWindow;
  } else if (st.scheduleWindow) {
    const end = Math.min(st.scheduleWindow.end, now);
    st.stats.sessionsCompleted++;
    st.stats.totalFocusMs += Math.max(0, end - st.scheduleWindow.since);
    st.scheduleWindow = null;
    dirty.scheduleWindow = null;
    dirty.stats = st.stats;
  }

  // Expiración de accesos por tiempo (red de seguridad si la alarma se perdió).
  let grantsDirty = false;
  const expiredRuleIds = [];
  for (const [domain, g] of Object.entries(st.timedGrants)) {
    if (g.expiresAt <= now) {
      expiredRuleIds.push(g.ruleId);
      delete st.timedGrants[domain];
      grantsDirty = true;
    }
  }
  if (grantsDirty) dirty.timedGrants = st.timedGrants;
  if (expiredRuleIds.length) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: expiredRuleIds });
  }

  if (Object.keys(dirty).length) await set(dirty);

  const active = isBlockingActive(st, now);
  await syncDynamicRules(st, active);
  await syncGrantRules(st);

  // Tick por minuto solo si hay horarios que evaluar.
  const tick = await chrome.alarms.get('tick');
  if (st.schedules.length && !tick) chrome.alarms.create('tick', { periodInMinutes: 1 });
  else if (!st.schedules.length && tick) chrome.alarms.clear('tick');

  if (active) await sweepTabs(st);
  return st;
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------

async function startSession(minutes) {
  const min = Math.max(1, Math.floor(Number(minutes) || 0));
  if (!min) throw new Error('Duración inválida');
  const st = await getAll();
  if (st.session) throw new Error('Ya hay una sesión activa');
  const now = Date.now();
  const patch = {
    session: { startedAt: now, endsAt: now + min * 60000, durationMin: min },
    lastSessionMinutes: min,
  };
  // Cupo "por sesión de foco": se recarga al iniciar cada sesión manual.
  if (effectiveSettings(st.settings).quotaPolicy === 'perSession') {
    patch.quota = { remaining: maxUses(st.settings), nextResetAt: 0 };
  }
  await set(patch);
  chrome.alarms.create('sessionEnd', { when: patch.session.endsAt });
  await evaluate();
}

async function performCancel(scope) {
  const now = Date.now();
  const st = await getAll();
  const dirty = {};
  if (scope === 'manual' && st.session) {
    st.stats.sessionsCancelled++;
    st.stats.totalFocusMs += Math.max(0, now - st.session.startedAt);
    dirty.stats = st.stats;
    dirty.session = null;
    chrome.alarms.clear('sessionEnd');
  } else if (scope === 'schedule' && st.scheduleWindow) {
    st.stats.sessionsCancelled++;
    st.stats.totalFocusMs += Math.max(0, now - st.scheduleWindow.since);
    dirty.stats = st.stats;
    dirty.scheduleSnoozeUntil = Math.max(st.scheduleWindow.end, now + 60000);
    dirty.scheduleWindow = null;
  } else if (scope === 'always' && st.alwaysOn) {
    if (st.alwaysOnSince) {
      st.stats.totalFocusMs += Math.max(0, now - st.alwaysOnSince);
      dirty.stats = st.stats;
    }
    dirty.alwaysOn = false;
    dirty.alwaysOnSince = 0;
  }
  if (Object.keys(dirty).length) await set(dirty);
  await evaluate();
}

function cancelScopeValid(st, now) {
  return {
    manual: !!st.session,
    schedule: !!st.scheduleWindow && isScheduleActive(st, now),
    always: st.alwaysOn,
  };
}

async function grantAccess(target, tabId) {
  const st = await getAll();
  const eff = effectiveSettings(st.settings);
  let domain = null;
  try {
    domain = findBlockedDomain(new URL(target).hostname, st.blockedDomains);
  } catch {
    /* URL inválida */
  }
  if (!domain) return; // ya no está bloqueado; la página navega igual

  if (eff.access.mode === 'timed') {
    const ms = Math.max(1, Number(eff.access.minutes) || 5) * 60000;
    const old = st.timedGrants[domain];
    if (old) {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [old.ruleId] });
    }
    const ruleId = st.grantSeq;
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [grantRule(ruleId, domain)] });
    st.timedGrants[domain] = { expiresAt: Date.now() + ms, ruleId };
    await set({ timedGrants: st.timedGrants, grantSeq: st.grantSeq + 1 });
    chrome.alarms.create('grant:' + domain, { when: st.timedGrants[domain].expiresAt });
  } else {
    if (tabId == null) throw new Error('No se pudo identificar la pestaña');
    const sess = await chrome.storage.session.get({ tabGrants: [], tabGrantSeq: TAB_GRANT_SEQ_START });
    const ruleId = sess.tabGrantSeq;
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [grantRule(ruleId, domain, tabId)] });
    sess.tabGrants.push({ tabId, domain, ruleId });
    await chrome.storage.session.set({ tabGrants: sess.tabGrants, tabGrantSeq: ruleId + 1 });
  }
}

async function resolveChallengeOutcome(mode, scope, target, senderTabId) {
  if (mode === 'cancel') {
    await performCancel(scope);
  } else {
    await grantAccess(target, senderTabId);
  }
}

// ---------------------------------------------------------------------------
// Mensajes
// ---------------------------------------------------------------------------

const handlers = {
  async getState() {
    const st = await evaluate();
    const now = Date.now();
    const eff = effectiveSettings(st.settings);
    // Tiempo total de bloqueo incluyendo lo que corre ahora mismo (sesión
    // manual, franja de horario y modo siempre activo aún no cerrados).
    let ongoingMs = 0;
    if (st.session) ongoingMs += Math.max(0, now - st.session.startedAt);
    if (st.scheduleWindow) ongoingMs += Math.max(0, now - st.scheduleWindow.since);
    if (st.alwaysOn && st.alwaysOnSince) ongoingMs += Math.max(0, now - st.alwaysOnSince);
    return {
      now,
      active: isBlockingActive(st, now),
      sources: {
        manual: !!st.session,
        schedule: isScheduleActive(st, now),
        always: st.alwaysOn,
      },
      session: st.session,
      lastSessionMinutes: st.lastSessionMinutes,
      blockedDomains: st.blockedDomains,
      allowedUrls: st.allowedUrls,
      schedules: st.schedules,
      alwaysOn: st.alwaysOn,
      scheduleSnoozeUntil: st.scheduleSnoozeUntil,
      scheduleWindow: st.scheduleWindow,
      settings: st.settings,
      effective: eff,
      quota: { ...st.quota, max: maxUses(st.settings), policy: eff.quotaPolicy },
      stats: { ...st.stats, totalFocusMsLive: st.stats.totalFocusMs + ongoingMs },
    };
  },

  async 'session:start'({ minutes }) {
    await startSession(minutes);
    return { ok: true };
  },

  async 'cancel:request'({ scope }) {
    const st = await getAll();
    const eff = effectiveSettings(st.settings);
    if (!['manual', 'schedule', 'always'].includes(scope)) throw new Error('Scope inválido');
    if (eff.cancelFriction === 'easy') {
      await performCancel(scope);
      return { done: true };
    }
    return { done: false, needsChallenge: true };
  },

  async 'always:set'({ on }) {
    if (!on) throw new Error('Para apagarlo usá cancel:request (aplica la fricción configurada)');
    const st = await getAll();
    if (!st.alwaysOn) await set({ alwaysOn: true, alwaysOnSince: Date.now() });
    await evaluate();
    return { ok: true };
  },

  async 'settings:update'({ patch }) {
    const st = await getAll();
    // Hard mode bloquea desafíos, acceso, cancelación y cupo — no la apariencia.
    const touchesLocked = patch.challenge || patch.access || patch.cancelFriction || patch.quotaPolicy;
    if (st.settings.hardMode && touchesLocked) {
      throw new Error('Hard mode activo: esta configuración está bloqueada');
    }
    const s = st.settings;
    if (patch.theme) {
      s.theme = patch.theme === 'dark' ? 'dark' : 'light';
    }
    if (patch.challenge) {
      const c = { ...s.challenge, ...patch.challenge };
      c.enabledTypes = (c.enabledTypes || []).filter((t) => CHALLENGE_TYPES.includes(t));
      if (!c.enabledTypes.length) throw new Error('Tiene que haber al menos un tipo de desafío habilitado');
      c.waitSeconds = Math.max(3, Math.floor(Number(c.waitSeconds) || 30));
      if (c.enabledTypes.includes('cognitive') && !(c.cognitiveEnabled || []).length) {
        throw new Error('Elegí al menos un desafío cognitivo');
      }
      c.difficulty = c.difficulty === 'hard' ? 'hard' : 'easy';
      s.challenge = c;
    }
    if (patch.access) {
      s.access = {
        mode: patch.access.mode === 'tab' ? 'tab' : 'timed',
        minutes: Math.max(1, Math.floor(Number(patch.access.minutes) || 5)),
      };
    }
    if (patch.cancelFriction) {
      s.cancelFriction = patch.cancelFriction === 'friction' ? 'friction' : 'easy';
    }
    if (patch.quotaPolicy) {
      if (!['weekly', 'daily', 'perSession'].includes(patch.quotaPolicy)) throw new Error('Política inválida');
      s.quotaPolicy = patch.quotaPolicy;
      const st2 = await getAll();
      const quota = st2.quota;
      quota.nextResetAt = computeNextReset(patch.quotaPolicy);
      await set({ quota });
    }
    await set({ settings: s });
    await evaluate();
    return { ok: true };
  },

  async 'lists:set'({ blockedDomains, allowedUrls }) {
    const patch = {};
    if (blockedDomains) {
      patch.blockedDomains = [...new Set(blockedDomains.map(normalizeDomain).filter(Boolean))];
    }
    if (allowedUrls) {
      patch.allowedUrls = [...new Set(allowedUrls.map(normalizeUrl).filter(Boolean))];
    }
    await set(patch);
    await evaluate();
    return { ok: true, ...patch };
  },

  async 'schedules:set'({ schedules }) {
    const clean = (schedules || [])
      .map((r) => ({
        id: r.id || crypto.randomUUID(),
        days: [...new Set((r.days || []).map(Number).filter((d) => d >= 0 && d <= 6))].sort(),
        start: /^\d{2}:\d{2}$/.test(r.start) ? r.start : null,
        end: /^\d{2}:\d{2}$/.test(r.end) ? r.end : null,
      }))
      .filter((r) => r.days.length && r.start && r.end && r.start !== r.end);
    await set({ schedules: clean });
    await evaluate();
    return { ok: true, schedules: clean };
  },

  async 'hardmode:set'({ on }) {
    const st = await getAll();
    if (on === st.settings.hardMode) return { ok: true };
    const settings = { ...st.settings, hardMode: !!on };
    const quota = st.quota;
    if (on) {
      // Preset fijo: cupo 1, reseteo semanal.
      quota.remaining = Math.min(quota.remaining, 1);
      quota.nextResetAt = computeNextReset('weekly');
    } else {
      quota.nextResetAt = computeNextReset(settings.quotaPolicy);
    }
    await set({ settings, quota });
    await evaluate();
    return { ok: true };
  },

  async 'challenge:init'({ mode, scope, target }, sender) {
    const st = await getAll();
    const now = Date.now();
    const eff = effectiveSettings(st.settings);
    const senderTabId = sender.tab ? sender.tab.id : null;

    let blocked = false;
    if (mode === 'access' && target) {
      const tabGrants = await getTabGrants();
      blocked = isBlockingActive(st, now) && shouldIntercept(target, senderTabId, st, tabGrants, now);
      if (blocked) {
        st.stats.accessAttempts++;
        await set({ stats: st.stats });
      }
    }
    return {
      blocked,
      cancelValid: mode === 'cancel' ? !!cancelScopeValid(st, now)[scope] : false,
      challenge: eff.challenge,
      access: eff.access,
      hardMode: st.settings.hardMode,
      quota: { ...st.quota, max: maxUses(st.settings), policy: eff.quotaPolicy },
    };
  },

  async 'challenge:solved'({ challengeType, mode, scope, target }, sender) {
    if (!CHALLENGE_TYPES.includes(challengeType)) throw new Error('Tipo de desafío inválido');
    const st = await getAll();
    st.stats.solved[challengeType]++;
    await set({ stats: st.stats });
    await resolveChallengeOutcome(mode, scope, target, sender.tab ? sender.tab.id : null);
    return { ok: true };
  },

  async 'emergency'({ mode, scope, target }, sender) {
    const st = await getAll();
    if (st.quota.remaining <= 0) throw new Error('No te quedan usos de emergencia');
    st.quota.remaining--;
    st.stats.emergenciesUsed++;
    await set({ quota: st.quota, stats: st.stats });
    await resolveChallengeOutcome(mode, scope, target, sender.tab ? sender.tab.id : null);
    return { ok: true, remaining: st.quota.remaining };
  },

  async 'stats:reset'() {
    const st = await getAll();
    const now = Date.now();
    const patch = { stats: structuredClone(DEFAULTS.stats) };
    // Re-anclar los bloqueos en curso para que el tiempo acumulado arranque de cero.
    if (st.alwaysOn) patch.alwaysOnSince = now;
    if (st.scheduleWindow) patch.scheduleWindow = { ...st.scheduleWindow, since: now };
    await set(patch);
    return { ok: true };
  },

  async 'closeMe'(_msg, sender) {
    if (sender.tab) await chrome.tabs.remove(sender.tab.id).catch(() => {});
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && handlers[msg.type];
  if (!h) return false;
  h(msg, sender).then(
    (res) => sendResponse(res || { ok: true }),
    (err) => sendResponse({ error: err && err.message ? err.message : String(err) }),
  );
  return true;
});

// ---------------------------------------------------------------------------
// Alarmas y ciclo de vida
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener(async (alarm) => {
  try {
    if (alarm.name.startsWith('grant:')) {
      const domain = alarm.name.slice(6);
      const st = await getAll();
      const g = st.timedGrants[domain];
      if (g && g.expiresAt <= Date.now() + 1000) {
        delete st.timedGrants[domain];
        await set({ timedGrants: st.timedGrants });
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [g.ruleId] });
      }
    }
    await evaluate();
  } catch (e) {
    console.error('FocusGate alarm', alarm.name, e);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  evaluate().catch((e) => console.error('FocusGate install', e));
});

chrome.runtime.onStartup.addListener(() => {
  evaluate().catch((e) => console.error('FocusGate startup', e));
});

// Autocuración cada vez que el service worker despierta.
evaluate().catch((e) => console.error('FocusGate wake', e));

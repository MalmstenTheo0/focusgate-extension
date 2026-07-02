// Esquema de datos y defaults de FocusGate (chrome.storage.local).

import { COGNITIVE_IDS } from './challenges.js';

export const CHALLENGE_TYPES = ['wait', 'cognitive', 'reflective'];

export const DEFAULT_SETTINGS = {
  challenge: {
    enabledTypes: ['wait'],
    waitSeconds: 30,
    cognitiveEnabled: [...COGNITIVE_IDS],
    difficulty: 'easy', // 'easy' | 'hard'
  },
  access: {
    mode: 'timed', // 'timed' | 'tab'
    minutes: 5,
  },
  cancelFriction: 'easy', // 'easy' | 'friction'
  quotaPolicy: 'weekly', // 'weekly' | 'daily' | 'perSession'
  hardMode: false,
  theme: 'light', // 'light' | 'dark' — no lo bloquea hard mode
};

export const DEFAULTS = {
  settings: DEFAULT_SETTINGS,
  blockedDomains: [],
  allowedUrls: [],
  schedules: [], // [{id, days:[0-6], start:'HH:MM', end:'HH:MM'}]
  alwaysOn: false,
  alwaysOnSince: 0, // desde cuándo corre el modo siempre activo (para tiempo total)
  session: null, // {startedAt, endsAt, durationMin}
  lastSessionMinutes: 25,
  scheduleSnoozeUntil: 0,
  scheduleWindow: null, // {since, end} ventana de horario en curso
  quota: { remaining: 3, nextResetAt: 0 },
  timedGrants: {}, // domain -> {expiresAt, ruleId}
  grantSeq: 3000,
  ruleFp: '',
  stats: {
    sessionsCompleted: 0,
    sessionsCancelled: 0,
    totalFocusMs: 0,
    accessAttempts: 0,
    solved: { wait: 0, cognitive: 0, reflective: 0 },
    emergenciesUsed: 0,
  },
};

// Preset fijo de Hard Mode (secciones 3, 4, 5 y 6 de la especificación).
// La configuración personal del usuario no se pisa: se calcula la configuración
// efectiva en cada uso, así al apagar hard mode se "restaura" sola.
export function effectiveSettings(s) {
  if (!s.hardMode) return s;
  return {
    ...s,
    challenge: {
      enabledTypes: ['cognitive', 'reflective'],
      waitSeconds: s.challenge.waitSeconds,
      cognitiveEnabled: [...COGNITIVE_IDS],
      difficulty: 'hard',
    },
    access: { mode: 'timed', minutes: 5 },
    cancelFriction: 'friction',
    quotaPolicy: 'weekly',
  };
}

export function maxUses(settings) {
  return settings.hardMode ? 1 : 3;
}

export async function getAll() {
  return chrome.storage.local.get(structuredClone(DEFAULTS));
}

export function set(patch) {
  return chrome.storage.local.set(patch);
}

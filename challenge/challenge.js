// Página de desafío de FocusGate.
// Se llega acá de dos formas:
//   ?target=<url original>            → intento de acceso a un sitio bloqueado
//   ?mode=cancel&scope=manual|schedule|always → detener un bloqueo con fricción

import { COGNITIVE, getCognitive, checkAnswer, pickPhrase } from '../common/challenges.js';
import { fmtDateTime } from '../common/util.js';
import { iconSvg } from '../common/icons.js';
import { initTheme } from '../common/theme.js';

initTheme();

const card = document.getElementById('card');
const subtitle = document.getElementById('subtitle');
const emergencyBox = document.getElementById('emergency-box');
const emergencyBtn = document.getElementById('emergency-btn');
const quotaNote = document.getElementById('quota-note');

const ctx = { mode: 'access', scope: 'manual', target: null, cfg: null };

function parseParams() {
  const href = location.href;
  const i = href.indexOf('target=');
  if (i !== -1) {
    ctx.mode = 'access';
    ctx.target = href.slice(i + 'target='.length);
    return;
  }
  const p = new URLSearchParams(location.search);
  ctx.mode = p.get('mode') === 'cancel' ? 'cancel' : 'access';
  ctx.scope = p.get('scope') || 'manual';
}

const send = (msg) => chrome.runtime.sendMessage(msg);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function labelChip(iconName, text) {
  const s = el('span', 'challenge-label');
  s.innerHTML = `${iconSvg(iconName, 12)} ${text}`;
  return s;
}

async function init() {
  parseParams();
  let res;
  try {
    res = await send({ type: 'challenge:init', mode: ctx.mode, scope: ctx.scope, target: ctx.target });
  } catch (e) {
    return showFatal('No se pudo contactar a la extensión. Recargá la página.');
  }
  if (!res || res.error) return showFatal(res ? res.error : 'Error desconocido');
  ctx.cfg = res;

  if (ctx.mode === 'access') {
    if (!ctx.target) return showFatal('Falta la URL de destino.');
    if (!res.blocked) {
      // El sitio ya no está bloqueado (fin de sesión, excepción o acceso vigente).
      location.replace(ctx.target);
      return;
    }
    let host = ctx.target;
    try { host = new URL(ctx.target).hostname; } catch { /* mostrar crudo */ }
    subtitle.innerHTML = '';
    subtitle.append('Este sitio está bloqueado durante tu período de foco: ');
    subtitle.append(Object.assign(el('b'), { textContent: host }));
  } else {
    if (!res.cancelValid) {
      return showDone('No hay ningún bloqueo activo para detener.', false);
    }
    subtitle.textContent = 'Para detener el bloqueo tenés que resolver un desafío.';
  }

  renderEmergency();
  startChallenge();
}

function renderEmergency() {
  const q = ctx.cfg.quota;
  emergencyBox.classList.remove('hidden');
  const setBtn = (txt) => {
    emergencyBtn.innerHTML = `${iconSvg('zap', 13)} ${txt}`;
  };
  if (q.remaining > 0) {
    const action = ctx.mode === 'access' ? 'entrar sin desafío' : 'detener sin desafío';
    setBtn(`Usar una urgencia y ${action} (quedan ${q.remaining})`);
    let armed = false;
    emergencyBtn.onclick = async () => {
      if (!armed) {
        armed = true;
        setBtn(`¿Confirmás? Vas a gastar 1 de tus ${q.remaining} usos`);
        setTimeout(() => {
          armed = false;
          setBtn(`Usar una urgencia y ${action} (quedan ${q.remaining})`);
        }, 4000);
        return;
      }
      emergencyBtn.disabled = true;
      const res = await send({ type: 'emergency', mode: ctx.mode, scope: ctx.scope, target: ctx.target });
      if (res && res.error) {
        emergencyBtn.disabled = false;
        quotaNote.textContent = res.error;
        return;
      }
      finish();
    };
  } else {
    emergencyBtn.classList.add('hidden');
  }
  const resetTxt = q.policy === 'perSession'
    ? 'El cupo se recarga al iniciar una nueva sesión de foco.'
    : `Próxima recarga del cupo: ${fmtDateTime(q.nextResetAt)}.`;
  quotaNote.textContent = `Urgencias disponibles: ${q.remaining}/${q.max}. ${resetTxt}`;
}

function startChallenge() {
  const c = ctx.cfg.challenge;
  let types = c.enabledTypes.filter(
    (t) => t !== 'cognitive' || (c.cognitiveEnabled && c.cognitiveEnabled.length),
  );
  if (!types.length) types = ['wait'];
  const type = pick(types);
  if (type === 'wait') renderWait();
  else if (type === 'cognitive') renderCognitive();
  else renderReflective();
}

async function solved(type) {
  const res = await send({
    type: 'challenge:solved',
    challengeType: type,
    mode: ctx.mode,
    scope: ctx.scope,
    target: ctx.target,
  });
  if (res && res.error) return showFatal(res.error);
  finish();
}

function finish() {
  if (ctx.mode === 'access') {
    location.replace(ctx.target);
  } else {
    showDone('Listo: el bloqueo se detuvo.', true);
  }
}

// --- Renderers -------------------------------------------------------------

function renderWait() {
  const secs = Math.max(1, ctx.cfg.challenge.waitSeconds);
  card.innerHTML = '';
  card.append(labelChip('hourglass', 'Espera forzada'));
  card.append(el('p', 'prompt', 'Respirá. Cuando el contador llegue a cero, podés continuar.'));
  const count = el('div', 'countdown', String(secs));
  const progress = el('div', 'progress');
  const bar = el('div');
  progress.append(bar);
  const btn = el('button', 'btn', 'Continuar');
  btn.disabled = true;
  card.append(count, progress, btn);

  const deadline = Date.now() + secs * 1000;
  const iv = setInterval(() => {
    const left = Math.max(0, deadline - Date.now());
    count.textContent = String(Math.ceil(left / 1000));
    bar.style.width = `${(1 - left / (secs * 1000)) * 100}%`;
    if (left <= 0) {
      clearInterval(iv);
      count.textContent = '0';
      bar.style.width = '100%';
      btn.disabled = false;
      btn.focus();
    }
  }, 200);
  btn.onclick = () => solved('wait');
}

function renderCognitive() {
  const c = ctx.cfg.challenge;
  const enabled = COGNITIVE.filter((ch) => c.cognitiveEnabled.includes(ch.id));
  const challenge = enabled.length ? pick(enabled) : pick(COGNITIVE);
  const gen = challenge.gen(c.difficulty);

  if (gen.memorize) renderMemorizePhase(challenge, gen);
  else renderCognitiveQuestion(challenge, gen, '');
}

function renderMemorizePhase(challenge, gen) {
  card.innerHTML = '';
  card.append(labelChip('lightbulb', challenge.name));
  card.append(el('p', 'prompt', 'Memorizá este número. Desaparece en unos segundos…'));
  card.append(el('div', 'memorize-digits', gen.memorize.text));
  const progress = el('div', 'progress');
  const bar = el('div');
  bar.style.width = '100%';
  progress.append(bar);
  card.append(progress);

  const start = Date.now();
  const iv = setInterval(() => {
    const left = Math.max(0, gen.memorize.showMs - (Date.now() - start));
    bar.style.width = `${(left / gen.memorize.showMs) * 100}%`;
    if (left <= 0) {
      clearInterval(iv);
      renderCognitiveQuestion(challenge, gen, '');
    }
  }, 100);
}

function renderCognitiveQuestion(challenge, gen, feedbackMsg) {
  card.innerHTML = '';
  card.append(labelChip('lightbulb', challenge.name));
  card.append(el('p', 'prompt', gen.prompt));
  if (gen.detail) card.append(el('div', 'detail', gen.detail));

  const input = el('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  if (gen.kind === 'numeric' && !gen.answer.includes(' ')) input.inputMode = 'numeric';
  const row = el('div', 'row');
  const btn = el('button', 'btn', 'Comprobar');
  row.append(btn);
  const feedback = el('p', 'feedback bad', feedbackMsg || '');
  card.append(input, row, feedback);
  input.focus();

  const submit = () => {
    if (checkAnswer(gen, input.value)) {
      feedback.className = 'feedback ok';
      feedback.textContent = '¡Correcto!';
      btn.disabled = true;
      solved('cognitive');
    } else {
      // Respuesta incorrecta: nuevo desafío para evitar prueba y error.
      renderCognitive();
      const fb = card.querySelector('.feedback');
      if (fb) {
        fb.className = 'feedback bad';
        fb.textContent = 'Incorrecto. Probá con este nuevo desafío.';
      }
    }
  };
  btn.onclick = submit;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
}

function renderReflective() {
  const phrase = pickPhrase();
  card.innerHTML = '';
  card.append(labelChip('pencil', 'Fricción reflexiva'));
  card.append(el('p', 'prompt', 'Transcribí esta frase, exactamente como está escrita:'));
  const phraseEl = el('div', 'phrase', phrase);
  const ta = el('textarea');
  ta.placeholder = 'Escribila acá, letra por letra…';
  ta.autocomplete = 'off';
  ta.spellcheck = false;
  const counter = el('p', 'typed-count', `0 / ${phrase.length}`);
  const row = el('div', 'row');
  const btn = el('button', 'btn', 'Continuar');
  btn.disabled = true;
  row.append(btn);
  card.append(phraseEl, ta, counter, row);
  ta.focus();

  // Sin atajos: se escribe a mano.
  for (const evName of ['paste', 'drop']) {
    ta.addEventListener(evName, (e) => e.preventDefault());
  }

  // Se normaliza a NFC para que un acento compuesto (a + ´) y el carácter
  // precompuesto (á) cuenten como iguales; sin esto el contador puede quedar
  // "congelado" en un error imposible de ver.
  const target = phrase.normalize('NFC');
  const charName = (ch) => (ch === ' ' ? 'un espacio' : `«${ch}»`);
  ta.addEventListener('input', () => {
    const val = ta.value.normalize('NFC');
    let okLen = 0;
    while (okLen < val.length && okLen < target.length && val[okLen] === target[okLen]) okLen++;
    const exact = val === target;
    let msg;
    if (exact) {
      msg = `${target.length} / ${target.length} ✓`;
    } else if (okLen >= target.length) {
      msg = `${target.length} / ${target.length} — sobra texto al final`;
    } else if (okLen < val.length) {
      msg = `${okLen} / ${target.length} — error en el carácter ${okLen + 1}: va ${charName(target[okLen])} y escribiste ${charName(val[okLen])}`;
    } else {
      msg = `${okLen} / ${target.length}`;
    }
    counter.textContent = msg;
    counter.className = exact ? 'typed-count ok' : 'typed-count';
    btn.disabled = !exact;
  });

  btn.onclick = () => solved('reflective');
}

// --- Pantallas terminales ----------------------------------------------------

function showDone(message, withClose) {
  emergencyBox.classList.add('hidden');
  card.innerHTML = '';
  const box = el('div', 'done');
  const big = el('div', 'big');
  big.innerHTML = iconSvg('check', 44);
  box.append(big);
  box.append(el('p', null, message));
  if (withClose) {
    const btn = el('button', 'btn', 'Cerrar pestaña');
    btn.onclick = () => {
      send({ type: 'closeMe' });
      window.close();
    };
    box.append(btn);
  }
  card.append(box);
}

function showFatal(message) {
  card.innerHTML = '';
  const box = el('div', 'done');
  const big = el('div', 'big warn');
  big.innerHTML = iconSvg('alert', 44);
  box.append(big);
  box.append(el('p', null, message));
  card.append(box);
}

init();

// Catálogo de desafíos cognitivos y frases reflexivas de FocusGate.
// Cada desafío cognitivo expone gen(difficulty) -> {
//   prompt: string,           texto de la consigna
//   detail: string|null,      texto secundario (ej. el texto donde contar letras)
//   answer: string,           respuesta canónica (para comparación por defecto)
//   kind: 'numeric'|'text',   tipo de input
//   memorize: {text, showMs}|null,  fase previa de memorización
//   check: (input)=>bool | null,    validación custom (si no, se compara answer)
// }

const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[ri(0, arr.length - 1)];

function stripAccents(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function checkAnswer(gen, input) {
  if (gen.check) return gen.check(input);
  const raw = String(input || '').trim();
  if (!raw) return false;
  if (gen.kind === 'numeric') {
    const n = Number(raw.replace(',', '.'));
    return Number.isFinite(n) && n === Number(gen.answer);
  }
  return stripAccents(raw.toLowerCase()) === stripAccents(gen.answer.toLowerCase());
}

const EASY_WORDS = [
  'playa', 'libro', 'verde', 'cielo', 'fuego', 'tigre', 'noche', 'campo',
  'reloj', 'salto', 'mundo', 'papel', 'nube', 'flores', 'barco', 'piedra',
];

const HARD_WORDS = [
  'elefante', 'mariposa', 'escritorio', 'biblioteca', 'chocolate', 'primavera',
  'telescopio', 'computadora', 'laberinto', 'herramienta', 'dinosaurio',
  'restaurante', 'bicicleta', 'carpintero', 'universidad', 'calendario',
];

const TEXT_WORDS = [
  'casa', 'perro', 'mate', 'silla', 'puerta', 'camino', 'viento', 'agua',
  'tarde', 'plaza', 'tren', 'pan', 'luna', 'monte', 'rio', 'valle', 'suelo',
  'rama', 'lago', 'nieve', 'costa', 'fuente', 'torre', 'campo', 'cerro',
];

function scramble(word) {
  const a = [...word];
  let out = word;
  for (let tries = 0; tries < 20 && out === word; tries++) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = ri(0, i);
      [a[i], a[j]] = [a[j], a[i]];
    }
    out = a.join('');
  }
  return out;
}

export const COGNITIVE = [
  {
    id: 'arith-chain',
    name: 'Cadena aritmética',
    gen(diff) {
      const hard = diff === 'hard';
      const steps = hard ? 4 : 2;
      let val = ri(hard ? 12 : 5, hard ? 40 : 20);
      let text = `Empezá con ${val}`;
      let usedMul = false;
      for (let i = 0; i < steps; i++) {
        const ops = hard && !usedMul ? ['+', '-', '*'] : ['+', '-'];
        const op = pick(ops);
        if (op === '*') {
          const k = ri(2, 4);
          text += `, multiplicalo por ${k}`;
          val *= k;
          usedMul = true;
        } else if (op === '+') {
          const k = ri(hard ? 7 : 2, hard ? 29 : 15);
          text += `, sumale ${k}`;
          val += k;
        } else {
          const k = ri(hard ? 7 : 2, hard ? 29 : 15);
          text += `, restale ${k}`;
          val -= k;
        }
      }
      text += '. ¿Cuánto da?';
      return { prompt: text, detail: null, answer: String(val), kind: 'numeric', memorize: null, check: null };
    },
  },
  {
    id: 'multiply',
    name: 'Multiplicación',
    gen(diff) {
      const hard = diff === 'hard';
      const a = hard ? ri(13, 29) : ri(3, 9);
      const b = hard ? ri(13, 49) : ri(12, 29);
      return {
        prompt: `¿Cuánto es ${a} × ${b}?`,
        detail: null,
        answer: String(a * b),
        kind: 'numeric',
        memorize: null,
        check: null,
      };
    },
  },
  {
    id: 'sequence',
    name: 'Secuencia numérica',
    gen(diff) {
      const hard = diff === 'hard';
      let terms = [];
      let answer;
      if (!hard) {
        const a = ri(2, 15);
        const d = ri(2, 9);
        terms = [a, a + d, a + 2 * d, a + 3 * d];
        answer = a + 4 * d;
      } else if (Math.random() < 0.5) {
        const a = ri(2, 5);
        const r = ri(2, 3);
        terms = [a, a * r, a * r * r, a * r * r * r];
        answer = a * r ** 4;
      } else {
        const a = ri(2, 12);
        const d0 = ri(2, 5);
        const inc = ri(1, 3);
        terms = [a];
        let d = d0;
        for (let i = 0; i < 4; i++) {
          terms.push(terms[terms.length - 1] + d);
          d += inc;
        }
        answer = terms.pop();
      }
      return {
        prompt: `¿Qué número sigue en la secuencia? ${terms.join(', ')}, …`,
        detail: null,
        answer: String(answer),
        kind: 'numeric',
        memorize: null,
        check: null,
      };
    },
  },
  {
    id: 'unscramble',
    name: 'Palabra desordenada',
    gen(diff) {
      const word = pick(diff === 'hard' ? HARD_WORDS : EASY_WORDS);
      return {
        prompt: 'Ordená las letras para formar una palabra en español:',
        detail: scramble(word).toUpperCase(),
        answer: word,
        kind: 'text',
        memorize: null,
        check: null,
      };
    },
  },
  {
    id: 'memory-digits',
    name: 'Memoria de dígitos',
    gen(diff) {
      const hard = diff === 'hard';
      const len = hard ? 9 : 5;
      let digits = String(ri(1, 9));
      for (let i = 1; i < len; i++) digits += String(ri(0, 9));
      return {
        prompt: 'Escribí el número que memorizaste:',
        detail: null,
        answer: digits,
        kind: 'numeric',
        memorize: { text: digits, showMs: hard ? 4000 : 5000 },
        check: (input) => String(input || '').trim() === digits,
      };
    },
  },
  {
    id: 'count-letter',
    name: 'Contar letras',
    gen(diff) {
      const hard = diff === 'hard';
      const nWords = hard ? 18 : 8;
      const words = [];
      for (let i = 0; i < nWords; i++) words.push(pick(TEXT_WORDS));
      const text = words.join(' ');
      const counts = {};
      for (const ch of text) {
        if (ch !== ' ') counts[ch] = (counts[ch] || 0) + 1;
      }
      const candidates = Object.keys(counts).filter((ch) => counts[ch] >= 2);
      const letter = pick(candidates);
      return {
        prompt: `¿Cuántas veces aparece la letra «${letter}» en este texto?`,
        detail: `«${text}»`,
        answer: String(counts[letter]),
        kind: 'numeric',
        memorize: null,
        check: null,
      };
    },
  },
  {
    id: 'sort-numbers',
    name: 'Ordenar números',
    gen(diff) {
      const hard = diff === 'hard';
      const n = hard ? 7 : 4;
      const nums = new Set();
      while (nums.size < n) nums.add(hard ? ri(-50, 99) : ri(1, 99));
      const list = [...nums];
      const sorted = [...list].sort((a, b) => a - b);
      return {
        prompt: 'Escribí estos números ordenados de menor a mayor, separados por espacios:',
        detail: list.join('   '),
        answer: sorted.join(' '),
        kind: 'text',
        memorize: null,
        check: (input) => {
          const parts = String(input || '').trim().split(/[\s,;]+/).filter(Boolean).map(Number);
          return parts.length === sorted.length && parts.every((v, i) => v === sorted[i]);
        },
      };
    },
  },
];

export const COGNITIVE_IDS = COGNITIVE.map((c) => c.id);

export function getCognitive(id) {
  return COGNITIVE.find((c) => c.id === id) || null;
}

// Frases reflexivas: ~300-420 caracteres cada una, sobre atención, redes y tiempo.
export const PHRASES = [
  'Cada vez que agarro el teléfono sin pensar, le regalo mi atención a una máquina diseñada para retenerla. Mi tiempo es mío: si voy a gastarlo, que sea porque yo lo decidí, no porque una notificación me lo pidió. La diferencia entre usar la tecnología y ser usado por ella está en quién da el primer paso: cuando el impulso viene de afuera, el beneficio casi nunca es para mí.',
  'El scroll infinito no tiene fondo ni final feliz. Puedo pasar una hora deslizando el pulgar y no recordar nada de lo que vi. La incomodidad de aburrirme un rato es el precio de recuperar mi capacidad de concentrarme, y es un precio bajo comparado con lo que pierdo cada semana en contenido que no elegí, que no busqué y que olvido a los pocos minutos de haberlo consumido.',
  'La atención es el recurso más valioso que tengo, y hay industrias enteras compitiendo por quedársela gratis. Elegir en qué pienso, y por cuánto tiempo, es una forma silenciosa pero poderosa de libertad personal. Nadie va a proteger mi concentración por mí: cada hábito que construyo hoy decide si mi mente me pertenece a mí o al mejor postor de la economía de la atención.',
  'No abro esta página porque la necesite: la abro porque mi mano ya conoce el camino. Los hábitos automáticos se rompen con fricción, y esta pausa incómoda existe justamente para devolverme el control de la decisión. Si después de escribir todo esto sigo queriendo entrar, que sea con un propósito claro y un límite de tiempo; si no, acabo de ahorrarme otra hora en piloto automático.',
  'Dentro de cinco años no voy a recordar ninguno de los videos que estoy por mirar, pero sí voy a sentir el peso de los proyectos que dejé a medias. La concentración de hoy es un regalo que le hago a mi versión futura, y cada bloque de foco que protejo es una inversión que se acumula en silencio: páginas escritas, cosas aprendidas y trabajo terminado que ningún algoritmo me va a devolver.',
  'Las redes sociales me muestran la vida editada de miles de personas mientras la mía queda en pausa. Comparar mi detrás de escena con el escenario de los demás solo me distrae de construir algo que valga la pena. El tiempo que gasto mirando lo que otros publican es tiempo que no uso en hacer algo que me gustaría contar: la envidia de cinco minutos nunca me dejó nada, el trabajo concentrado siempre.',
  'Cada interrupción cuesta mucho más que los segundos que dura: mi cabeza tarda varios minutos en volver a concentrarse de verdad. Proteger un bloque de foco no es rigidez, es respeto por mi propio trabajo y mi tiempo. Las personas que admiro por lo que logran no tienen más horas que yo: tienen menos fugas, menos pestañas abiertas y más momentos en los que están completamente en una sola cosa.',
  'El aburrimiento no es un problema urgente que haya que resolver con una pantalla. De la mente desocupada salen las ideas, los planes y las preguntas importantes que nunca aparecen mientras estoy mirando el teléfono. Si cada hueco del día lo relleno con estímulos, no le dejo espacio a mi cabeza para digerir lo que vivió, ordenar lo que piensa y darse cuenta de qué quiere hacer de verdad.',
  'Si no decido yo a qué le presto atención, hay un algoritmo dispuesto a decidirlo por mí, y sus objetivos no son los míos. Esta pausa es un recordatorio de que la puerta la abro yo, cuando tengo un motivo real. Las plataformas miden su éxito en minutos de permanencia; yo debería medir el mío en lo que aprendo, en lo que termino y en lo tranquilo que me voy a dormir sabiendo que el día fue mío.',
  'Quería entrar a este sitio en piloto automático, sin un propósito claro. Antes de seguir, me pregunto: ¿qué vine a buscar exactamente y qué voy a dejar de hacer mientras tanto? Si no tengo respuesta, mejor vuelvo a lo mío. Y si la tengo, entro sabiendo que la pestaña tiene un costo: cada minuto acá es un minuto menos en lo que dije que era importante cuando planeé mi día esta mañana.',
];

export function pickPhrase() {
  return pick(PHRASES);
}

'use strict';

const $ = id => document.getElementById(id);
const tracks = ['Бас', 'Лид'];
const letters = ['A', 'B', 'C', 'D'];
const scale = [0, 3, 5, 7, 10, 12];
const noteNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = pitch => noteNames[pitch % 12] + (Math.floor(pitch / 12) - 1);
const percent = n => n + '%';
const ms = n => n + ' мс';
const hz = n => n >= 1000 ? (n / 1000).toFixed(1) + ' кГц' : n + ' Гц';
const signed = n => n > 0 ? '+' + n : String(n);
const presets = [
  { wave: 'sawtooth', cutoff: 2400, character: 24, delay: 32, reverb: 18, attack: 8, decay: 170, sustain: 60, release: 220, rate: 2, depth: 26, resonance: 38, pan: -18, level: 76 },
  { wave: 'sine', cutoff: 1800, character: 2.1, delay: 32, reverb: 18, attack: 12, decay: 310, sustain: 45, release: 420, rate: 1, depth: 42, ratio: 2, pan: 18, level: 65 }
];
const channels = presets.map(preset => ({ ...preset, mute: false, solo: false }));
const master = { volume: 70, limit: -1 };
const live = { swing: 57, bass: 16, lead: 12, random: 1 };
const waveNames = [[['sawtooth', 'Пила + саб'], ['square', 'Квадрат + саб'], ['triangle', 'Треугольник + саб']], [['sine', 'Синус FM'], ['triangle', 'Треугольник FM'], ['sawtooth', 'Пила FM']]];
const step = (track, index, enabled, transpose = 0) => ({
  enabled,
  pitch: (track ? 60 : 36) + scale[index % scale.length] + transpose,
  length: 72,
  accent: index % 4 === 0 ? 84 : 69,
  chance: 100,
  cutoff: 2600,
  repeats: 1,
  offset: 0,
  glide: 0,
  sequenced: true
});
const seeds = [
  [[0, 3, 6, 10, 14], [0, 2, 4, 7, 8, 11]],
  [[0, 2, 6, 8, 13], [1, 4, 6, 10]],
  [[0, 4, 8, 12], [0, 3, 6, 9]],
  [[0, 3, 5, 8, 10, 13], [2, 4, 7, 11]]
];
const patterns = seeds.map((seed, pattern) => seed.map((row, track) =>
  Array.from({ length: 16 }, (_, index) => step(track, index, row.includes(index), pattern === 2 ? 3 : 0))));
Object.assign(patterns[0][1][4], { pitch: 64, chance: 65, repeats: 2, offset: 12, glide: 35 });

let audio;
let playing = false;
let starting = false;
let transportVersion = 0;
let pattern = 0;
let queued = null;
let copyMode = false;
let selected = [1, 4];
let octave = 4;
let clock = 0;
let nextTime = 0;
let timer;
let events = [];
let scheduled = [];
let shown = -1;
let shownHeads = [-1, -1];
const held = new Map();
const bpm = () => Math.min(240, Math.max(40, Number($('bpm').value) || 112));
const lengthOf = track => track ? live.lead : live.bass;
const report = message => {
  $('status').hidden = !message;
  $('status').textContent = message;
};
async function activate() {
  try {
    if (!audio) audio = new KonturAudio();
    syncMix();
    if (audio.context.state !== 'running') await audio.context.resume();
    report('');
    return true;
  } catch {
    report('Не удалось запустить звук. Проверь аудиовыход браузера и попробуй снова.');
    return false;
  }
}
function syncMix() { audio?.setMix(channels, master, bpm()); }

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
function button(label, action, className) {
  const node = element('button', className, label);
  node.type = 'button';
  if (action) node.addEventListener('click', action);
  return node;
}
function range(parent, model, key, label, min, max, increment = 1, format = String, after = () => {}) {
  const field = element('label', 'field');
  const output = element('output');
  const input = element('input');
  input.type = 'range';
  input.min = min;
  input.max = max;
  input.step = increment;
  input.value = model[key];
  output.textContent = format(model[key]);
  input.addEventListener('input', () => {
    model[key] = Number(input.value);
    output.textContent = format(model[key]);
    after();
  });
  field.append(element('span', '', label), output, input);
  parent.append(field);
}
function choice(parent, model, key, label, options, numeric = true) {
  const field = element('label', 'field');
  const select = element('select');
  for (const [value, name] of options) {
    const option = element('option', '', name);
    option.value = value;
    select.append(option);
  }
  select.value = model[key];
  select.addEventListener('change', () => { model[key] = numeric ? Number(select.value) : select.value; });
  field.append(element('span', '', label), select);
  parent.append(field);
}

const sequence = $('sequence');
const numbers = element('div', 'seq-row');
numbers.append(element('span', 'spacer'));
for (let i = 1; i <= 16; i++) numbers.append(element('span', '', String(i).padStart(2, '0')));
sequence.append(numbers);
const pads = tracks.map((name, track) => {
  const row = element('div', track ? 'seq-row' : 'seq-row bass');
  row.append(element('strong', '', name));
  const buttons = Array.from({ length: 16 }, (_, i) => button('', () => {
    if (selected[0] === track && selected[1] === i) flipStep();
    else {
      selected = [track, i];
      renderSteps();
      renderEditor();
    }
  }, 'step'));
  row.append(...buttons);
  sequence.append(row);
  return buttons;
});
function renderSteps() {
  pads.forEach((row, track) => row.forEach((pad, index) => {
    const item = patterns[pattern][track][index];
    pad.classList.toggle('on', item.enabled);
    pad.classList.toggle('outside', index >= lengthOf(track));
    pad.classList.toggle('selected', selected[0] === track && selected[1] === index);
    pad.setAttribute('aria-label', tracks[track] + ', шаг ' + (index + 1) + ', ' + noteName(item.pitch) + (item.enabled ? ', включён' : ', выключен'));
  }));
}
function editTarget() { return patterns[pattern][selected[0]][selected[1]]; }
function flipStep() {
  const item = editTarget();
  item.enabled = !item.enabled;
  renderSteps();
  renderToggle();
}
function renderToggle() {
  const on = editTarget().enabled;
  $('step-toggle').textContent = on ? 'Шаг включён' : 'Шаг выключен';
  $('step-toggle').classList.toggle('active', on);
  $('step-toggle').setAttribute('aria-pressed', on);
}
function renderEditor() {
  const [track, index] = selected;
  $('editor').classList.toggle('bass', track === 0);
  $('selection').textContent = tracks[track] + ' / шаг ' + String(index + 1).padStart(2, '0') + '  ·  паттерн ' + letters[pattern];
  renderToggle();
  const panel = $('step-fields');
  panel.replaceChildren();
  const item = editTarget();
  range(panel, item, 'pitch', 'Нота', 24, 96, 1, noteName, renderSteps);
  range(panel, item, 'length', 'Длина', 5, 100, 1, percent);
  range(panel, item, 'accent', 'Акцент', 0, 100, 1, percent);
  range(panel, item, 'chance', 'Шанс', 0, 100, 1, percent);
  range(panel, item, 'cutoff', 'Фильтр', 200, 9800, 100, hz);
  range(panel, item, 'repeats', 'Повторы', 1, 4, 1, n => '×' + n);
  range(panel, item, 'offset', 'Сдвиг', -45, 45, 1, n => ms(signed(n)));
  range(panel, item, 'glide', 'Скольжение', 0, 200, 1, ms);
}
$('step-toggle').onclick = flipStep;
function targets() { return live.random === 2 ? [0, 1] : [live.random]; }
$('random').onclick = () => {
  for (const track of targets()) {
    patterns[pattern][track].forEach((item, index) => {
      Object.assign(item, step(track, Math.floor(Math.random() * scale.length), Math.random() < 0.48));
      if (index === 0) item.enabled = true;
      item.chance = Math.random() < 0.3 ? 55 : 100;
      item.accent = 55 + Math.floor(Math.random() * 46);
    });
  }
  renderSteps();
  renderEditor();
};
$('clear').onclick = () => {
  patterns[pattern].flat().forEach(item => { item.enabled = false; });
  renderSteps();
  renderEditor();
};
const patternButtons = letters.map((letter, n) => button(letter, () => {
  if (copyMode) {
    if (n !== pattern) patterns[n] = patterns[pattern].map(row => row.map(item => ({ ...item })));
    copyMode = false;
  } else if (playing) {
    queued = n === pattern || n === queued ? null : n;
  } else {
    pattern = n;
    renderSteps();
    renderEditor();
  }
  renderPatterns();
}));
$('patterns').append(...patternButtons);
function renderPatterns() {
  patternButtons.forEach((pad, n) => {
    pad.classList.toggle('active', pattern === n);
    pad.classList.toggle('queued', queued === n);
    pad.setAttribute('aria-pressed', pattern === n);
  });
  $('copy').classList.toggle('active', copyMode);
  $('copy').setAttribute('aria-pressed', copyMode);
  $('queue').textContent = copyMode ? 'Выбери паттерн для копии' : queued === null ? '' : 'В очереди ' + letters[queued];
}
$('copy').onclick = () => { copyMode = !copyMode; renderPatterns(); };
const liveFields = $('live-fields');
range(liveFields, live, 'swing', 'Свинг', 50, 72, 1, percent);
range(liveFields, live, 'bass', 'Бас / шаги', 1, 16, 1, String, renderSteps);
range(liveFields, live, 'lead', 'Лид / шаги', 1, 16, 1, String, renderSteps);
choice(liveFields, live, 'random', 'Рандом для', [[0, 'Бас'], [1, 'Лид'], [2, 'Оба']]);

const meterBars = [];
channels.forEach((settings, track) => {
  const channel = element('section', track ? 'panel channel' : 'panel channel bass');
  const heading = element('div', 'heading');
  const wave = element('select', 'active');
  wave.setAttribute('aria-label', 'Форма волны: ' + tracks[track]);
  for (const [value, title] of waveNames[track]) {
    const option = element('option', '', title);
    option.value = value;
    wave.append(option);
  }
  wave.value = settings.wave;
  wave.onchange = () => { settings.wave = wave.value; };
  heading.append(element('h2', '', tracks[track]), wave);
  const fields = element('div', 'fields main-controls');
  range(fields, settings, 'cutoff', 'Фильтр', 100, 9000, 50, hz);
  range(fields, settings, 'character', track ? 'Глубина FM' : 'Драйв', 0, track ? 8 : 100, track ? 0.1 : 1, track ? String : percent);
  range(fields, settings, 'delay', 'Дилей', 0, 100, 1, percent, syncMix);
  range(fields, settings, 'reverb', 'Реверб', 0, 100, 1, percent, syncMix);
  const meter = element('div', 'meter');
  const meterTrack = element('div', 'meter-track');
  const bar = element('span', 'meter-bar');
  meterTrack.append(bar);
  meterBars.push(bar);
  const level = element('input');
  level.type = 'range';
  level.min = 0;
  level.max = 100;
  level.value = settings.level;
  level.setAttribute('aria-label', 'Громкость канала ' + tracks[track]);
  level.oninput = () => { settings.level = Number(level.value); syncMix(); };
  meter.append(element('span', '', 'Уровень'), meterTrack, level);
  for (const [property, short, title] of [['mute', 'M', 'Заглушить'], ['solo', 'S', 'Соло']]) {
    const toggle = button(short, () => {
      settings[property] = !settings[property];
      toggle.setAttribute('aria-pressed', settings[property]);
      toggle.classList.toggle('active', settings[property]);
      syncMix();
    });
    toggle.setAttribute('aria-label', title + ' · ' + tracks[track]);
    toggle.setAttribute('aria-pressed', 'false');
    meter.append(toggle);
  }
  const modulation = element('div', 'fields');
  range(modulation, settings, 'attack', 'Атака', 2, 200, 1, ms);
  range(modulation, settings, 'decay', 'Спад', 10, 600, 1, ms);
  range(modulation, settings, 'sustain', 'Сустейн', 0, 100, 1, percent);
  range(modulation, settings, 'release', 'Релиз', 15, 750, 1, ms);
  choice(modulation, settings, 'rate', track ? 'LFO → FM' : 'LFO → фильтр', [[0.25, '1/1'], [0.5, '1/2'], [1, '1/4'], [2, '1/8'], [4, '1/16']]);
  range(modulation, settings, 'depth', 'Глубина LFO', 0, 100, 1, percent);
  if (track) range(modulation, settings, 'ratio', 'FM Ratio', 0.5, 8, 0.5, n => n + ' : 1');
  else range(modulation, settings, 'resonance', 'Резонанс', 0, 100, 1, percent);
  range(modulation, settings, 'pan', 'Панорама', -100, 100, 1, signed, syncMix);
  channel.append(heading, element('p', '', track ? '02 / FM-СИНТЕЗ' : '01 / СУБТРАКТИВНЫЙ'), fields, meter, element('h3', '', 'Огибающая и модуляция'), modulation);
  $('channels').append(channel);
});
const masterFields = $('master-fields');
range(masterFields, master, 'volume', 'Громкость', 0, 100, 1, percent, syncMix);
range(masterFields, channels[0], 'pan', 'Бас L/R', -100, 100, 1, signed, syncMix);
range(masterFields, channels[1], 'pan', 'Лид L/R', -100, 100, 1, signed, syncMix);
range(masterFields, master, 'limit', 'Лимитер', -36, 0, 1, n => n + ' дБ', syncMix);
document.querySelectorAll('.channel input').forEach(input => input.addEventListener('input', syncPan));
masterFields.addEventListener('input', syncPan);
function syncPan() {
  channels.forEach(({ pan }, track) => {
    for (const parent of [masterFields.children[track + 1], $('channels').children[track].lastChild.lastChild]) {
      parent.querySelector('input').value = pan;
      parent.querySelector('output').textContent = signed(pan);
    }
  });
}

function schedule() {
  const now = audio.context.currentTime;
  const tempo = bpm();
  const interval = 60 / tempo / 4;
  if (nextTime < now - interval) nextTime = now + 0.055;
  scheduled = scheduled.filter(note => note.expires > now);
  while (nextTime < now + 0.105) {
    if (clock % 16 === 0 && queued !== null) {
      pattern = queued;
      queued = null;
      renderPatterns();
      renderSteps();
      renderEditor();
    }
    const barStep = clock % 16;
    const heads = channels.map((_, track) => clock % lengthOf(track));
    const time = nextTime + (barStep % 2) * (live.swing - 50) * interval / 50;
    events.push({ time, barStep, heads });
    heads.forEach((index, track) => {
      const item = patterns[pattern][track][index];
      if (!item.enabled || Math.random() * 100 >= item.chance) return;
      const span = interval / item.repeats;
      const offset = Math.min(span * 0.35, item.offset / 1000);
      for (let i = 0; i < item.repeats; i++) {
        const when = time + offset + i * span;
        const duration = span * item.length / 100;
        const release = audio.note(track, channels[track], item, when, duration, tempo);
        scheduled.push({ release, expires: when + duration + channels[track].release / 1000 + 0.02 });
      }
    });
    clock++;
    nextTime += interval;
  }
}
async function start() {
  if (playing || starting) return;
  starting = true;
  const version = ++transportVersion;
  const ready = await activate();
  if (version !== transportVersion) return;
  starting = false;
  if (!ready) return;
  playing = true;
  $('play').disabled = true;
  clock = 0;
  nextTime = audio.context.currentTime + 0.08;
  schedule();
  timer = setInterval(schedule, 20);
}
function stop() {
  ++transportVersion;
  starting = false;
  playing = false;
  $('play').disabled = false;
  clearInterval(timer);
  for (const note of scheduled) note.release(undefined, true);
  if (audio) audio.channels.forEach(channel => { channel.previousPitch = null; });
  scheduled = [];
  events = [];
  queued = null;
  renderPatterns();
  showPosition(-1, [-1, -1]);
}
function showPosition(position, heads) {
  if (position === shown && heads.every((head, track) => head === shownHeads[track])) return;
  shown = position;
  shownHeads = heads;
  $('position').textContent = (position < 0 ? '—' : position + 1) + ' / 16';
  pads.forEach((row, track) => row.forEach((pad, i) => pad.classList.toggle('playhead', i === heads[track])));
}
$('play').onclick = start;
$('stop').onclick = stop;
$('bpm').addEventListener('input', syncMix);
$('bpm').addEventListener('change', () => { $('bpm').value = bpm(); syncMix(); });

const whites = [['A', 0], ['S', 2], ['D', 4], ['F', 5], ['G', 7], ['H', 9], ['J', 11], ['K', 12]];
const blacks = [['W', 1, 1], ['E', 3, 2], ['T', 6, 4], ['Y', 8, 5], ['U', 10, 6]];
const keys = new Map();
function refreshKey(key) {
  key.classList.toggle('held', [...held.values()].some(note => note.key === key));
}
async function keyOn(source, semitone, key) {
  if (held.has(source)) return;
  const note = { key, release: null };
  const pitch = (octave + 1) * 12 + semitone;
  held.set(source, note);
  refreshKey(key);
  if (!await activate()) {
    if (held.get(source) === note) keyOff(source);
    return;
  }
  if (held.get(source) !== note) return;
  note.release = audio.note(1, channels[1], { pitch, accent: 90, glide: 0 }, audio.context.currentTime, null, bpm());
}
function keyOff(source) {
  const note = held.get(source);
  if (!note) return;
  held.delete(source);
  note.release?.();
  refreshKey(note.key);
}
for (const [letter, semitone, black] of [...whites, ...blacks]) {
  const key = button(letter, null, black ? 'key black' : 'key');
  key.setAttribute('aria-label', noteNames[semitone % 12] + ' · ' + letter);
  if (black) key.style.setProperty('--left', black * 12.5 + '%');
  key.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    key.setPointerCapture(event.pointerId);
    keyOn('pointer' + event.pointerId, semitone, key);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    key.addEventListener(event, pointer => keyOff('pointer' + pointer.pointerId));
  }
  key.addEventListener('keydown', event => {
    if (!['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) keyOn('focused', semitone, key);
  });
  key.addEventListener('blur', () => keyOff('focused'));
  $('keys').append(key);
  keys.set('Key' + letter, [semitone, key]);
}
document.addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches('input, select, textarea')) return;
  if (event.code === 'Space' && (!event.target.matches('button') || event.target.closest('.transport'))) {
    event.preventDefault();
    if (playing || starting) stop();
    else start();
  }
  if (keys.has(event.code)) keyOn(event.code, ...keys.get(event.code));
});
document.addEventListener('keyup', event => {
  keyOff(event.code);
  if (['Enter', ' '].includes(event.key)) keyOff('focused');
});
window.addEventListener('blur', () => [...held.keys()].forEach(keyOff));
function setOctave(value) {
  octave = Math.max(1, Math.min(6, value));
  $('octave').textContent = octave;
  $('oct-down').disabled = octave === 1;
  $('oct-up').disabled = octave === 6;
}
$('oct-down').onclick = () => setOctave(octave - 1);
$('oct-up').onclick = () => setOctave(octave + 1);

const canvas = $('scope');
const context = canvas.getContext('2d');
const samples = channels.map(() => new Float32Array(1024));
let width = 0;
let height = 0;
new ResizeObserver(() => {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}).observe(canvas);
function animate() {
  requestAnimationFrame(animate);
  const now = audio?.context.currentTime ?? 0;
  let event;
  while (events.length && events[0].time <= now) event = events.shift();
  if (event) showPosition(event.barStep, event.heads);
  context.clearRect(0, 0, width, height);
  context.strokeStyle = '#28302a';
  context.beginPath();
  for (let i = 0; i <= 8; i++) {
    context.moveTo(width * i / 8, 0);
    context.lineTo(width * i / 8, height);
  }
  for (let i = 0; i <= 4; i++) {
    context.moveTo(0, height * i / 4);
    context.lineTo(width, height * i / 4);
  }
  context.stroke();
  samples.forEach((row, track) => {
    audio?.channels[track].analyser.getFloatTimeDomainData(row);
    let sum = 0;
    context.strokeStyle = track ? '#d9fd6b' : '#ff9eaa';
    context.beginPath();
    for (let i = 0; i < row.length; i++) {
      const value = row[i];
      sum += value * value;
      const y = height * (0.5 - Math.max(-1, Math.min(1, value * 2.5)) * 0.47) + (track ? -1 : 1);
      const x = width * i / (row.length - 1);
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
    meterBars[track].style.transform = 'scaleX(' + Math.min(1, Math.sqrt(sum / row.length) * 5) + ')';
  });
}
renderSteps();
renderEditor();
renderPatterns();
setOctave(octave);
requestAnimationFrame(animate);

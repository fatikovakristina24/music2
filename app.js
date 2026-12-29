'use strict';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const colors = ['#ff9eaa', '#d9fd6b'];
const scales = [[0,2,3,5,7,8,10], [0,2,4,5,7,9,11], [0,3,5,7,10]];
const resolution = 256;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const bpm = () => clamp(Number($('tempo').value) || 112, 40, 220);
const master = { volume: 70, limit: -2 };
const channels = [
  { wave:'sawtooth', cutoff:2400, character:24, delay:32, reverb:16, attack:8, decay:170, sustain:60, release:220, rate:2, depth:26, resonance:38, pan:-28, level:70 },
  { wave:'sine', cutoff:1800, character:2.1, delay:20, reverb:18, attack:12, decay:310, sustain:45, release:420, rate:1, depth:42, ratio:2, pan:28, level:65 }
];
let audio;
let running = false;
let active = 0;
let cursor = 0;
let pointer = null;
let previous;
let history = [];
let lines = initialLines();
let crossings = [];
let width, height;
let timer, nextTime, stepNumber;
let frames = [];
let voices = [];
let playhead = null;
let flash = -1;
const held = new Map();

function initialLines() {
  return [0,1].map(track => Array.from({length:resolution + 1}, (_, i) => {
    const t = i / resolution * Math.PI * 2;
    return track ? .51 + .24 * Math.cos(2*t + .45) + .08 * Math.sin(4*t)
      : .48 - .28 * Math.sin(1.5*t - .6) + .09 * Math.sin(3*t);
  }));
}

function updateCrossings() {
  crossings = [];
  let side = 0;
  let last = 0;
  for (let i = 0; i <= resolution; i++) {
    const delta = lines[0][i] - lines[1][i];
    if (delta === 0) continue;
    if (side && Math.sign(delta) !== Math.sign(side)) {
      const fraction = side / (side - delta);
      crossings.push({x:last + (i-last)*fraction, y:lines[0][last] + (lines[0][i]-lines[0][last])*fraction});
    }
    last = i;
    side = delta;
  }
  $('count').textContent = 'Пересечений за цикл · ' + crossings.length;
  draw();
}
function choose(index) {
  active = index;
  $('first').setAttribute('aria-pressed', index === 0);
  $('second').setAttribute('aria-pressed', index === 1);
  draw();
}
$('first').onclick = () => choose(0);
$('second').onclick = () => choose(1);
function save() {
  history.push(lines.map(row => row.slice()));
  if (history.length > 50) history.shift();
  $('undo').disabled = false;
}
$('undo').onclick = () => {
  if (history.length) lines = history.pop();
  $('undo').disabled = !history.length;
  updateCrossings();
};
$('undo').disabled = true;
$('reset').onclick = () => {
  save();
  lines = initialLines();
  updateCrossings();
};

function stroke(event) {
  const box = canvas.getBoundingClientRect();
  const x = clamp(Math.round((event.clientX-box.left)/box.width*resolution),0,resolution);
  const y = clamp((event.clientY-box.top)/box.height,.035,.965);
  const row = lines[active];
  if (previous && previous.x !== x) {
    for (let i = Math.min(previous.x,x); i <= Math.max(previous.x,x); i++) {
      row[i] = previous.y + (y-previous.y)*(i-previous.x)/(x-previous.x);
    }
  }
  row[x] = y;
  cursor = x;
  previous = {x,y};
  updateCrossings();
}
canvas.onpointerdown = event => {
  if (pointer !== null || event.button !== 0) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  previous = null;
  save();
  stroke(event);
};
canvas.onpointermove = event => { if (pointer === event.pointerId) stroke(event); };
canvas.onlostpointercapture = event => { if (event.pointerId === pointer) pointer = null; };
canvas.onkeydown = event => {
  if (!event.key.startsWith('Arrow')) return;
  event.preventDefault();
  if (['ArrowLeft','ArrowRight'].includes(event.key)) {
    cursor = clamp(cursor + (event.key === 'ArrowLeft' ? -1 : 1),0,resolution);
  } else {
    if (!event.repeat) save();
    lines[active][cursor] = clamp(lines[active][cursor] + (event.key === 'ArrowUp' ? -.025 : .025),.035,.965);
    updateCrossings();
  }
  draw();
};
canvas.onblur = canvas.onfocus = () => draw();

function dot(x,y,r,color) {
  ctx.beginPath();
  ctx.arc(x,y,r,0,Math.PI*2);
  ctx.fillStyle = color;
  ctx.fill();
}
function draw() {
  if (!width) return;
  ctx.clearRect(0,0,width,height);
  ctx.strokeStyle = '#28302a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i=1;i<16;i++) {
    ctx.moveTo(width*i/16,0);
    ctx.lineTo(width*i/16,height);
  }
  for (let i=1;i<10;i++) {
    ctx.moveTo(0,height*i/10);
    ctx.lineTo(width,height*i/10);
  }
  ctx.stroke();
  for (const track of [1-active,active]) {
    ctx.strokeStyle = colors[track];
    for (let j=12;j>=0;j--) {
      ctx.lineWidth = j ? 1 : track === active ? 4 : 3;
      ctx.globalAlpha = j ? .36 : 1;
      ctx.beginPath();
      lines[track].forEach((value,i) => {
        const u = i/resolution;
        const spread = j*.007*(track ? -1 : 1)*(1+.65*Math.sin(6*Math.PI*u));
        ctx.lineTo(u*width,(value+spread)*height);
      });
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  for (const point of crossings) {
    const x = point.x/resolution*width;
    dot(x,point.y*height,5,'#f2f1e8');
    dot(x,point.y*height,2.5,'#101211');
  }
  if (canvas.matches(':focus-visible')) dot(cursor/resolution*width,lines[active][cursor]*height,7,'white');
  if (playhead !== null) {
    const x = playhead*width;
    ctx.fillStyle = '#ffffff88';
    ctx.fillRect(x,0,1.5,height);
    lines.forEach((row,i) => dot(x,row[Math.round(playhead*resolution)]*height,8,colors[i]));
  }
}

new ResizeObserver(() => {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width*ratio;
  canvas.height = height*ratio;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  draw();
}).observe(canvas);

function mix() { audio?.setMix(channels,master,bpm()); }
function slider(parent,model,key,title,min,max,unit='',step=1) {
  const label = document.createElement('label');
  const output = document.createElement('output');
  const input = document.createElement('input');
  Object.assign(input,{type:'range',min,max,step,value:model[key]});
  input.setAttribute('aria-label',title);
  output.textContent = model[key]+unit;
  input.oninput = () => {
    model[key] = Number(input.value);
    output.textContent = model[key]+unit;
    mix();
  };
  label.append(title,output,input);
  parent.append(label);
}
slider($('master'),master,'volume','Громкость',0,100,'%');
channels.forEach((model,i) => {
  const parent = $(i ? 'b':'a');
  const wave = document.createElement('select');
  wave.setAttribute('aria-label','Тембр линии '+(i?'Б':'А'));
  const types = i ? {sine:'Синус FM',triangle:'Треугольник FM',sawtooth:'Пила FM'}
    : {sawtooth:'Пила + саб',square:'Квадрат + саб',triangle:'Треугольник + саб'};
  for (const [value,name] of Object.entries(types)) wave.add(new Option(name,value));
  wave.onchange = () => { model.wave = wave.value; };
  parent.append(wave);
  slider(parent,model,'cutoff','Фильтр',100,9000,' Гц',50);
  slider(parent,model,i?'reverb':'delay',i?'Реверб':'Дилей',0,100,'%');
  const details = document.createElement('details');
  const title = document.createElement('summary');
  title.textContent = 'Настроить звук';
  details.append(title);
  parent.append(details);
  slider(details,model,'level','Уровень',0,100,'%');
  slider(details,model,'pan','Панорама',-100,100);
  slider(details,model,i?'delay':'reverb',i?'Дилей':'Реверб',0,100,'%');
  slider(details,model,'character',i?'Глубина FM':'Драйв',0,i?8:100,'',i?.1:1);
  if (i) slider(details,model,'ratio','Отношение частот',.5,8,'',.5);
  else slider(details,model,'resonance','Резонанс',0,100,'%');
  slider(details,model,'attack','Атака',2,200,' мс');
  slider(details,model,'decay','Спад',10,600,' мс');
  slider(details,model,'sustain','Сустейн',0,100,'%');
  slider(details,model,'release','Релиз',15,750,' мс');
  slider(details,model,'depth','Глубина LFO',0,100,'%');
  slider(details,model,'rate','Частота LFO',.25,4,'×',.25);
});
$('mode').onchange = () => {
  $('explain').textContent = [
    'В точке встречи линии меняются тембрами до следующего пересечения.',
    'В точке встречи обе линии повторяют ноту октавой выше.',
    'Каждая линия сохраняет свой тембр на протяжении всего цикла.'
  ][$('mode').selectedIndex];
};
$('mode').onchange();
$('tempo').onchange = () => { $('tempo').value = bpm(); mix(); };

function unlock() {
  if (!audio) audio = new KonturAudio();
  if (audio.context.state !== 'running') audio.context.resume();
  mix();
}
function pitch(value) {
  const notes = scales[$('scale').selectedIndex];
  const degree = Math.round((1-value)*notes.length*3);
  return 36 + Math.floor(degree/notes.length)*12 + notes[degree%notes.length];
}
function trigger(track,timbre,midi,time,duration,accent) {
  const release = audio.note(track,channels[timbre],{pitch:midi,accent,glide:35,sequenced:true},time,duration,bpm(),timbre);
  voices.push({release,until:time+duration+1});
}
function schedule() {
  const now = audio.context.currentTime;
  const span = 15/bpm();
  voices = voices.filter(v => v.until>now);
  if (nextTime < now) nextTime = now+.015;
  while (nextTime < now+.09) {
    const x = stepNumber*8;
    const mode = $('mode').selectedIndex;
    const before = crossings.filter(c => c.x<=x).length;
    const hits = crossings.filter(c => c.x>x && c.x<=x+8);
    frames.push({time:nextTime,span,step:stepNumber,hits});
    for (let track=0;track<2;track++) {
      const timbre = !mode && before%2 ? 1-track : track;
      trigger(track,timbre,pitch(lines[track][x]),nextTime,span*.82,stepNumber%4 ? 61:86);
      hits.forEach((hit,i) => {
        const time = nextTime + (hit.x-x)/8*span;
        if (mode === 0) trigger(track,(before+i+1)%2 ? 1-track:track,pitch(hit.y),time,span*.56,85);
        if (mode === 1) trigger(track,track,pitch(hit.y)+12,time+span*.5,span*.65,75);
      });
    }
    stepNumber = (stepNumber+1)%32;
    nextTime += span;
  }
}
function animate() {
  if (!running) return;
  const now = audio.context.currentTime;
  while (frames.length>1 && frames[1].time<=now) frames.shift();
  const frame = frames[0];
  if (frame) {
    playhead = (frame.step+clamp((now-frame.time)/frame.span,0,1))/32;
    for (const hit of frame.hits) {
      if (Math.abs(hit.x-playhead*resolution)<1.6) flash = now;
    }
    draw();
    if (now-flash<.14) {
      ctx.fillStyle = 'rgba(255,255,255,'+(.12*(1-(now-flash)/.14))+')';
      ctx.fillRect(playhead*width-18,0,36,height);
    }
  }
  requestAnimationFrame(animate);
}
function toggle() {
  if (running) {
    running = false;
    clearInterval(timer);
    voices.forEach(v => v.release(undefined,true));
    voices = [];
    frames = [];
    playhead = null;
    $('play').textContent = 'Играть';
    draw();
    return;
  }
  unlock();
  running = true;
  stepNumber = 0;
  nextTime = audio.context.currentTime+.04;
  $('play').textContent = 'Стоп';
  schedule();
  timer = setInterval(schedule,20);
  animate();
}
$('play').onclick = toggle;
document.onkeydown = event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches('input[type=number],select')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    toggle();
  }
  if (event.code === 'Digit1' || event.code === 'Digit2') choose(Number(event.code.slice(-1))-1);
  const key = ['KeyA','KeyS','KeyD','KeyF','KeyG','KeyH','KeyJ','KeyK'].indexOf(event.code);
  if (key<0 || held.has(event.code)) return;
  unlock();
  const notes = scales[$('scale').selectedIndex];
  const midi = 48+12*Math.floor(key/notes.length)+notes[key%notes.length];
  held.set(event.code,audio.note(active,channels[active],{pitch:midi,accent:85,glide:0},audio.context.currentTime,null,bpm()));
};
document.onkeyup = event => {
  held.get(event.code)?.();
  held.delete(event.code);
};
window.onblur = () => {
  held.forEach(release => release());
  held.clear();
};
choose(0);
updateCrossings();

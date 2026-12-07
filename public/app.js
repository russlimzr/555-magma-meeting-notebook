'use strict';

const $ = (selector) => document.querySelector(selector);
const audio = $('#meeting-audio');
const slider = $('#seek');
const chapterList = $('#chapter-list');
const field = $('#search');
const filter = $('#category');
const dialog = $('#speaker-dialog');
const durationFallback = 10108;
const groupNames = { '555': '555 founder', magma: 'Magma team', russell: 'Russell', discussion: 'Several speakers' };
let speakers = { ...groupNames };
let chapters = [];
let wave = [];
let visibleCount = 7;
let activeTime = -1;
let consoleVisible = true;
let toastTimer;
let dragging = false;
let pendingTime = readTime();
let chaptersReady = false;

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function formatTime(raw) {
  const time = Math.max(0, Math.floor(Number(raw) || 0));
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const seconds = String(time % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds;
}

function trackDuration() {
  return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationFallback;
}

function clamp(time) { return Math.max(0, Math.min(trackDuration(), Number(time) || 0)); }

function readTime() {
  const raw = new URL(location.href).searchParams.get('t');
  return raw && /^\d+(\.\d+)?$/.test(raw) ? Math.min(durationFallback, Number(raw)) : 0;
}

function urlAt(time) {
  const url = new URL(location.href);
  url.searchParams.set('t', String(Math.floor(clamp(time))));
  url.hash = '';
  return url;
}

function notice(message, manualUrl) {
  const toast = $('#toast');
  clearTimeout(toastTimer);
  toast.replaceChildren(document.createTextNode(message));
  toast.hidden = false;
  if (manualUrl) {
    const link = el('input');
    link.readOnly = true;
    link.setAttribute('aria-label', 'Timestamped meeting URL');
    link.value = manualUrl;
    toast.append(link);
    link.select();
  }
  toastTimer = setTimeout(() => { toast.hidden = true; }, manualUrl ? 15000 : 2400);
}

async function copyTime(raw) {
  const time = Math.floor(clamp(raw));
  const href = urlAt(time).href;
  try {
    await navigator.clipboard.writeText(href);
    notice('Link copied for ' + formatTime(time));
  } catch {
    notice('Copy this link ', href);
  }
}

function chapterAt(time) {
  let active;
  for (const chapter of chapters) {
    if (chapter.time > time) break;
    active = chapter;
  }
  return active;
}

function showActive(time, force) {
  const current = chapterAt(time);
  const id = current ? current.time : -1;
  if (force || activeTime !== id) {
    activeTime = id;
    $('#player-topic').textContent = current ? current.title : 'Meeting recording';
    chapterList.querySelectorAll('.chapter').forEach((row) => {
      const isActive = Number(row.dataset.time) === id;
      row.classList.toggle('active', isActive);
      if (isActive) row.setAttribute('aria-current', 'time');
      else row.removeAttribute('aria-current');
    });
  }
  $('#mini-text').textContent = formatTime(time) + ' · ' + (current ? current.title : 'Meeting recording');
}

function drawWave(time) {
  const canvas = $('#waveform');
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const scale = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const fraction = clamp(time) / trackDuration();
  if (!wave.length) {
    ctx.fillStyle = '#709077'; ctx.fillRect(0, height / 2 - 1, width, 2);
    ctx.fillStyle = '#f4c21c'; ctx.fillRect(0, height / 2 - 1, width * fraction, 2);
    return;
  }
  const count = Math.min(wave.length, Math.max(12, Math.floor(width / 4)));
  const spacing = width / count;
  for (let i = 0; i < count; i++) {
    const value = wave[Math.min(wave.length - 1, Math.floor((i + 0.5) * wave.length / count))];
    const bar = Math.max(2, value * height);
    ctx.fillStyle = i / count < fraction ? '#f4c21c' : '#97b096';
    ctx.fillRect(i * spacing, (height - bar) / 2, Math.max(1, spacing - 1.5), bar);
  }
}

function updateTime(raw) {
  const time = clamp(raw);
  slider.value = time;
  slider.setAttribute('aria-valuetext', formatTime(time) + ' of ' + formatTime(trackDuration()));
  $('#elapsed').textContent = formatTime(time);
  $('#duration').textContent = formatTime(trackDuration());
  drawWave(time);
  showActive(time, false);
}

function reflectPlayback() {
  const isPlaying = !audio.paused && !audio.ended;
  document.querySelectorAll('.play-toggle').forEach((btn) => {
    btn.setAttribute('aria-label', isPlaying ? 'Pause recording' : 'Play recording');
    btn.querySelector('use').setAttribute('href', isPlaying ? '#i-pause' : '#i-play');
  });
  $('#mini-player').hidden = consoleVisible || !isPlaying;
}

function audioStatus(message) {
  const status = $('#audio-status');
  status.textContent = message;
  status.hidden = !message;
}

function startAudio() {
  audioStatus('');
  const promise = audio.play();
  if (promise) promise.catch((error) => {
    if (error.name === 'AbortError') return;
    audioStatus(error.name === 'NotAllowedError' ? 'Press play to listen from the selected time.' : 'Audio could not start. Check your connection and press play again.');
    reflectPlayback();
  });
}

function seekTo(time, play) {
  pendingTime = clamp(time);
  if (audio.readyState >= 1) {
    audio.currentTime = pendingTime;
    pendingTime = null;
  }
  updateTime(time);
  if (play) startAudio();
}

audio.addEventListener('loadedmetadata', () => {
  slider.max = String(Math.ceil(trackDuration()));
  if (pendingTime !== null) seekTo(pendingTime, false);
  updateTime(audio.currentTime);
});
audio.addEventListener('timeupdate', () => {
  if (!dragging && pendingTime === null) updateTime(audio.currentTime);
});
['playing', 'pause', 'ended', 'play'].forEach((event) => audio.addEventListener(event, reflectPlayback));
audio.addEventListener('error', () => audioStatus('The audio is unavailable. Check your connection and try again.'));
document.querySelectorAll('.play-toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!audio.paused) { audio.pause(); return; }
    if (audio.error) { pendingTime = Number(slider.value); audio.load(); }
    startAudio();
  });
});
slider.addEventListener('input', () => { dragging = true; updateTime(Number(slider.value)); });
slider.addEventListener('change', () => {
  const time = Number(slider.value);
  dragging = false;
  history.replaceState(null, '', urlAt(time));
  seekTo(time, false);
});
slider.addEventListener('blur', () => { dragging = false; });
$('#speed').addEventListener('change', (event) => { audio.playbackRate = Number(event.target.value); });
document.querySelectorAll('.share-current').forEach((btn) => btn.addEventListener('click', () => copyTime(Number(slider.value))));
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-jump]');
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const time = Number(link.dataset.jump);
  const url = urlAt(time);
  if (location.href !== url.href) history.pushState(null, '', url);
  seekTo(time, true);
});
window.addEventListener('popstate', () => seekTo(readTime(), false));
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => { consoleVisible = entry.isIntersecting; reflectPlayback(); }).observe($('#recording'));
}
if ('ResizeObserver' in window) new ResizeObserver(() => drawWave(Number(slider.value))).observe($('#waveform'));
else window.addEventListener('resize', () => drawWave(Number(slider.value)));
if (audio.readyState >= 1) seekTo(pendingTime, false);
else updateTime(pendingTime);

function chapterRow(chapter) {
  const row = el('li', 'chapter');
  row.dataset.time = chapter.time;
  const jump = el('a', 'stamp');
  jump.href = urlAt(chapter.time).href;
  jump.dataset.jump = chapter.time;
  jump.setAttribute('aria-label', 'Play ' + chapter.title + ' at ' + formatTime(chapter.time));
  jump.append(icon('play'), el('span', '', formatTime(chapter.time)));
  const body = el('div', 'chapter-body');
  const identity = el('div', 'chapter-identity');
  identity.append(el('span', '', speakers[chapter.speaker] || 'Discussion'), el('span', '', chapter.category));
  const title = el('h3');
  const titleLink = el('a', '', chapter.title);
  titleLink.href = jump.href;
  titleLink.dataset.jump = chapter.time;
  title.append(titleLink);
  body.append(identity, title, el('p', '', chapter.summary));
  if (chapter.details.length) {
    const details = el('details');
    const list = el('ul');
    chapter.details.forEach((detail) => list.append(el('li', '', detail)));
    details.append(el('summary', '', 'Meeting details'), list);
    body.append(details);
  }
  const share = el('button', 'icon-btn chapter-share');
  share.title = 'Copy link to ' + formatTime(chapter.time);
  share.setAttribute('aria-label', 'Copy link to ' + chapter.title);
  share.append(icon('link'));
  share.addEventListener('click', () => copyTime(chapter.time));
  row.append(jump, body, share);
  return row;
}

function renderChapters() {
  if (!chaptersReady) return;
  const words = field.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = chapters.filter((chapter) => {
    const content = [chapter.title, chapter.summary, chapter.category, speakers[chapter.speaker], ...chapter.details].join(' ').toLowerCase();
    return (!filter.value || chapter.category === filter.value) && words.every((word) => content.includes(word));
  });
  const state = $('#list-state');
  const shown = matches.slice(0, visibleCount);
  state.textContent = matches.length ? (shown.length < matches.length ? shown.length + ' of ' : '') + matches.length + (matches.length === 1 ? ' chapter' : ' chapters') : 'No chapters match your search. ';
  if (!matches.length && (words.length || filter.value)) {
    const reset = el('button', '', 'Clear filters');
    reset.addEventListener('click', () => { field.value = ''; filter.value = ''; visibleCount = 7; renderChapters(); field.focus(); });
    state.append(reset);
  }
  chapterList.replaceChildren(...shown.map(chapterRow));
  const more = $('#more');
  more.hidden = shown.length >= matches.length;
  more.textContent = 'Show all ' + matches.length + ' chapters';
  showActive(Number(slider.value), true);
}

function filterChapters() { visibleCount = field.value.trim() || filter.value ? Infinity : 7; renderChapters(); }
field.addEventListener('input', filterChapters);
filter.addEventListener('change', filterChapters);
$('#more').addEventListener('click', () => {
  const previous = chapterList.children.length;
  visibleCount = Infinity;
  renderChapters();
  chapterList.children[previous]?.querySelector('.stamp')?.focus({ preventScroll: true });
});

async function getJSON(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error('Request failed');
  return response.json();
}

async function loadChapters() {
  try {
    chapters = (await getJSON('/assets/chapters.json')).sort((a, b) => a.time - b.time);
    const categories = Array.from(new Set(chapters.map((chapter) => chapter.category))).sort();
    categories.forEach((category) => filter.add(new Option(category, category)));
    chaptersReady = true;
    if (readTime() >= (chapters[7]?.time ?? Infinity)) visibleCount = Infinity;
    renderChapters();
  } catch {
    const state = $('#list-state');
    state.textContent = 'Chapter notes could not load. ';
    const retry = el('button', '', 'Try again');
    retry.addEventListener('click', loadChapters);
    state.append(retry);
  }
}

const speakerSelect = $('#speaker-id');
const speakerName = $('#speaker-name');
const saveStatus = $('#save-status');
function fillSpeakers(preferred) {
  const id = preferred || speakerSelect.value || '555';
  speakerSelect.replaceChildren();
  Object.keys(groupNames).forEach((key) => speakerSelect.add(new Option(speakers[key], key)));
  speakerSelect.value = id;
  speakerName.value = speakers[id] || '';
}
let lastNamesFetch = 0;
let refreshPending;
function refreshSpeakers() {
  if (refreshPending) return refreshPending;
  lastNamesFetch = Date.now();
  refreshPending = getJSON('/api/speakers', { cache: 'no-store' }).then((result) => {
    if (dialog.open || !Object.keys(groupNames).some((key) => result.speakers[key] !== speakers[key])) return;
    speakers = { ...groupNames, ...result.speakers };
    fillSpeakers();
    renderChapters();
  }).catch(() => {}).finally(() => { refreshPending = null; });
  return refreshPending;
}
function refreshVisible() {
  if (!document.hidden && !dialog.open && Date.now() - lastNamesFetch > 3000) refreshSpeakers();
}
window.addEventListener('focus', refreshVisible);
document.addEventListener('visibilitychange', refreshVisible);
setInterval(refreshVisible, 25000);
refreshSpeakers();
document.querySelectorAll('.edit-speakers,.open-speakers').forEach((button) => button.addEventListener('click', () => {
  fillSpeakers();
  saveStatus.textContent = '';
  dialog.showModal();
}));
$('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});
speakerSelect.addEventListener('change', () => { speakerName.value = speakers[speakerSelect.value]; saveStatus.textContent = ''; });
$('#speaker-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = speakerSelect.value;
  const name = speakerName.value.trim();
  if (!name) { speakerName.focus(); saveStatus.textContent = 'Enter a display name.'; return; }
  const save = $('#save-name');
  save.disabled = true;
  speakerSelect.disabled = true;
  speakerName.readOnly = true;
  saveStatus.textContent = 'Saving…';
  try {
    const result = await getJSON('/api/speakers', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name }) });
    speakers = { ...speakers, ...result.speakers };
    fillSpeakers(id);
    renderChapters();
    saveStatus.textContent = 'Name saved for everyone.';
  } catch {
    saveStatus.textContent = 'Could not save. Please try again.';
  } finally {
    save.disabled = false;
    speakerSelect.disabled = false;
    speakerName.readOnly = false;
  }
});
fillSpeakers();
loadChapters();
getJSON('/assets/waveform.json').then((values) => { wave = values; drawWave(Number(slider.value)); }).catch(() => {});

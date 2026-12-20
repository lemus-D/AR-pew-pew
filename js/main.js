import { SHIRT_COLORS, sampleTorsoLab, colorDistance } from './color.js';
import { Detector } from './detector.js';
import { HostNet, ClientNet, randomCode } from './net.js';
import { HostGame, RULES } from './game.js';
import { sfx, unlockAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const WEAPON = { MAG: 10, FIRE_MS: 220, RELOAD_MS: 1600 };
const MODE_LABEL = { '1v1': '1v1', ffa: 'Free-for-all', teams: 'Teams', practice: 'Practice' };

const video = $('cam');
const canvas = $('overlay');
const g2d = canvas.getContext('2d');
const detector = new Detector(video);
detector.onStatus = (s) => { $('model-status').textContent = s; };

const app = {
  role: null,          // 'host' | 'client' | 'practice'
  net: null, host: null,
  myId: null, snap: null,
  profile: { name: '', color: localStorage.getItem('arpp-color') || 'any', team: 0 },
  ammo: WEAPON.MAG, reloading: false, lastFire: 0,
  wasAlive: true, localDiedAt: 0,
  targets: [],         // identified persons this frame
  lastSeenSent: 0,
};
window.__ar = { app, detector };   // debug / test hook

// ---------------------------------------------------------------- screens
function show(name) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
}

function menuMsg(t) { $('menu-msg').textContent = t; }

// ---------------------------------------------------------------- camera
async function startCamera() {
  if (video.srcObject) return;
  if (!window.isSecureContext) throw new Error('Camera needs HTTPS. Open the game from an https:// address.');
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  await video.play().catch(() => {});
  try { await navigator.wakeLock?.request('screen'); } catch {}
}

async function prepare() {
  unlockAudio();
  app.profile.name = $('in-name').value.trim() || 'Player';
  localStorage.setItem('arpp-name', app.profile.name);
  await startCamera();
  if (!params.has('nomodel')) detector.load().catch((e) => { detector.onStatus('Detection failed to load: ' + e.message); });
  detector.start();
}

// ---------------------------------------------------------------- messaging
function send(msg) {
  if (app.role === 'client') app.net.send(msg);
  else app.host?.handle(app.myId, msg);
}

function onMessage(msg) {
  if (msg.t === 'state') onState(msg);
  else if (msg.t === 'event') onEvent(msg);
  else if (msg.t === 'welcome') app.myId = msg.id;
  else if (msg.t === 'reject') leave(msg.reason);
}

function makeHost(practice) {
  const local = (m) => onMessage(m);
  app.host = new HostGame({
    practice,
    broadcast: (m) => { app.net?.broadcast(m); local(m); },
    sendTo: (id, m) => (id === app.myId ? local(m) : app.net?.send(id, m)),
    kick: (id, m) => app.net?.kick(id, m),
  });
}

async function hostGame() {
  try {
    await prepare();
    menuMsg('Creating room…');
    app.role = 'host';
    app.net = new HostNet({
      onMessage: (id, m) => app.host.handle(id, m),
      onLeave: (id) => { const p = app.host.players.get(id); app.host.remove(id); if (p) feed(`${p.name} left`); },
    });
    let code = randomCode();
    for (let i = 0; ; i++) {
      try { await app.net.open(code); break; } catch (e) {
        if (i < 2 && /in use/.test(e.message)) { code = randomCode(); continue; }
        throw e;
      }
    }
    app.myId = app.net.id;
    makeHost(false);
    app.host.handle(app.myId, { t: 'join', ...app.profile });
    $('lobby-code').textContent = code;
    menuMsg('');
  } catch (e) { fail(e); }
}

async function joinGame(code) {
  code = code.trim().toUpperCase();
  if (code.length !== 4) return menuMsg('Enter the 4-letter room code.');
  try {
    await prepare();
    menuMsg('Joining…');
    app.role = 'client';
    app.net = new ClientNet({ onMessage, onClose: () => leave('Disconnected from host.') });
    await app.net.open(code);
    app.net.send({ t: 'join', ...app.profile });
    $('lobby-code').textContent = code;
    menuMsg('');
  } catch (e) { fail(e); }
}

async function practice() {
  try {
    await prepare();
    app.role = 'practice';
    app.myId = 'me';
    makeHost(true);
    app.host.handle('me', { t: 'join', ...app.profile, color: 'any' });
    const dummy = app.host.newPlayer('dummy', { name: 'Dummy' });
    dummy.bot = true;
    app.host.players.set('dummy', dummy);
    app.host.dirty = true;
    resetWeapon();
  } catch (e) { fail(e); }
}

function fail(e) {
  console.error(e);
  app.net?.close(); app.host?.destroy();
  Object.assign(app, { net: null, host: null, role: null, snap: null, myId: null });
  menuMsg(e.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access and try again.' : e.message);
  show('menu');
}

function leave(reason) {
  const url = new URL(location.href);
  url.searchParams.delete('room');
  if (reason) sessionStorage.setItem('arpp-msg', reason);
  location.href = url.toString();
}

// ---------------------------------------------------------------- state
const me = () => app.snap?.players.find((p) => p.id === app.myId);
const byId = (id) => app.snap?.players.find((p) => p.id === id);

function onState(s) {
  const prevPhase = app.snap?.phase;
  app.snap = s;
  if (s.phase === 'lobby') { show('lobby'); renderLobby(); }
  else { show('game'); }
  if (s.phase === 'playing' && prevPhase !== 'playing') { resetWeapon(); $('end').classList.add('hidden'); }
  if (s.phase === 'ended') renderEnd();
  const m = me();
  if (m) {
    if (app.wasAlive && !m.alive) { app.localDiedAt = performance.now(); }
    app.wasAlive = m.alive;
  }
  renderScore();
  if (!$('board').classList.contains('hidden')) renderBoard($('board-table'));
}

function onEvent(ev) {
  const name = (id) => byId(id)?.name || '?';
  if (ev.kind === 'hit') {
    if (ev.target === app.myId) hurt();
    if (ev.shooter === app.myId) { hitmarker(ev.head ? 'head' : ''); ev.head ? sfx.head() : sfx.hit(); }
  } else if (ev.kind === 'kill') {
    const mine = ev.killer === app.myId || ev.victim === app.myId;
    feed(`${name(ev.killer)} ${ev.head ? '⌖' : '▸'} ${name(ev.victim)}`, mine ? 'kf-me' : ev.head ? 'kf-head' : '');
    if (ev.killer === app.myId) { hitmarker('kill'); sfx.kill(); centerMsg(ev.head ? 'HEADSHOT' : 'ELIMINATED ' + name(ev.victim), 1200); }
    if (ev.victim === app.myId) sfx.death();
  } else if (ev.kind === 'respawn' && ev.id === app.myId) {
    resetWeapon(); sfx.spawn(); centerMsg('BACK IN', 900);
  } else if (ev.kind === 'start') {
    resetWeapon(); centerMsg('FIGHT', 1200);
  }
}

// ---------------------------------------------------------------- lobby
function fillColorSelect() {
  const sel = $('sel-color');
  sel.innerHTML = Object.entries(SHIRT_COLORS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  sel.value = app.profile.color;
}

function swatch(color) {
  const hex = SHIRT_COLORS[color]?.hex;
  return `<span class="swatch" style="background:${hex || 'repeating-linear-gradient(45deg,#555 0 3px,#222 3px 6px)'}"></span>`;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderLobby() {
  const s = app.snap, isHost = app.role === 'host';
  $('host-settings').classList.toggle('hidden', !isHost);
  $('btn-start').classList.toggle('hidden', !isHost);
  $('team-row').classList.toggle('hidden', s.mode !== 'teams');
  if (isHost) { $('sel-mode').value = s.mode; $('in-limit').value = s.limit; }
  $('lobby-mode').textContent = `${MODE_LABEL[s.mode]} · first to ${s.limit} ${s.mode === 'teams' ? 'team kills' : 'kills'}`;

  const hostId = app.role === 'host' ? app.myId : null;
  $('lobby-players').innerHTML = s.players.map((p) => `
    <li>${swatch(p.color)}<span>${esc(p.name)}${p.id === app.myId ? ' (you)' : ''}</span>
    <span class="tag">${s.mode === 'teams' ? RULES.TEAM_NAMES[p.team] : ''}${p.id === hostId ? ' host' : ''}</span></li>`).join('');

  // Warnings about telling players apart
  const warn = [];
  if (s.mode !== '1v1' && s.players.length > 2) {
    if (s.players.some((p) => p.color === 'any')) warn.push('Everyone should set a shirt color so hits go to the right player.');
    for (const a of s.players) for (const b of s.players) {
      if (a.id < b.id && a.color !== 'any' && a.color === b.color && (s.mode !== 'teams' || a.team !== b.team)) {
        warn.push(`${a.name} and ${b.name} are opponents with the same shirt color.`);
      }
    }
  }
  $('lobby-warn').textContent = warn.join(' ');

  const n = s.players.length;
  const ok = s.mode === '1v1' ? n === 2 : n >= 2;
  $('btn-start').disabled = !ok;
  $('lobby-status').textContent = isHost
    ? (ok ? 'Ready.' : s.mode === '1v1' ? 'Waiting for exactly 2 players…' : 'Waiting for players…')
    : 'Waiting for host to start…';
}

function pushProfile() {
  localStorage.setItem('arpp-color', app.profile.color);
  send({ t: 'profile', ...app.profile });
}

// ---------------------------------------------------------------- targeting
function videoToScreen() {
  const vw = video.videoWidth, vh = video.videoHeight, sw = innerWidth, sh = innerHeight;
  if (!vw || !vh) return null;
  const k = Math.max(sw / vw, sh / vh);
  return { k, ox: (sw - vw * k) / 2, oy: (sh - vh * k) / 2 };
}

function identify() {
  const s = app.snap, m = me();
  const map = videoToScreen();
  if (!s || !m || !map) return [];
  const others = s.players.filter((p) => p.id !== app.myId);
  const colored = others.filter((p) => p.color !== 'any');
  return detector.persons.map((d) => {
    const [x, y, w, h] = d.bbox;
    let player = null;
    if (others.length === 1) player = others[0];
    else if (colored.length) {
      const lab = detector.fake ? d.lab : sampleTorsoLab(video, d.bbox);
      if (lab) player = colored.reduce((best, p) => (colorDistance(lab, p.color) < colorDistance(lab, best.color) ? p : best));
    }
    let rel = 'unknown';
    if (player) rel = !player.alive ? 'down' : s.mode === 'teams' && player.team === m.team ? 'ally' : 'enemy';
    return { player, rel, score: d.score, box: [x * map.k + map.ox, y * map.k + map.oy, w * map.k, h * map.k] };
  });
}

function targetAtCrosshair() {
  const cx = innerWidth / 2, cy = innerHeight / 2;
  let best = null;
  for (const t of app.targets) {
    const [x, y, w, h] = t.box;
    if (cx >= x && cx <= x + w && cy >= y && cy <= y + h && (!best || t.score > best.score)) best = t;
  }
  if (best) best.head = cy < best.box[1] + best.box[3] * 0.2;
  return best;
}

function reportSeen(now) {
  if (now - app.lastSeenSent < 250 || app.snap?.phase !== 'playing') return;
  app.lastSeenSent = now;
  const others = app.snap.players.filter((p) => p.id !== app.myId).map((p) => p.id);
  const ids = new Set();
  for (const t of app.targets) {
    if (t.player) ids.add(t.player.id);
    else others.forEach((id) => ids.add(id));   // can't tell who it is: assume it could be anyone
  }
  send({ t: 'seen', ids: [...ids] });
}

// ---------------------------------------------------------------- weapon
function resetWeapon() {
  app.ammo = WEAPON.MAG; app.reloading = false;
  $('reload-hint').textContent = '';
}

function reload() {
  if (app.reloading || app.ammo === WEAPON.MAG || !me()?.alive) return;
  app.reloading = true; sfx.reload();
  $('reload-hint').textContent = 'RELOADING';
  setTimeout(() => { if (app.reloading) { app.ammo = WEAPON.MAG; app.reloading = false; $('reload-hint').textContent = ''; } }, WEAPON.RELOAD_MS);
}

function fire() {
  const m = me(), now = performance.now();
  if (app.snap?.phase !== 'playing' || !m?.alive || app.reloading || now - app.lastFire < WEAPON.FIRE_MS) return;
  if (app.ammo <= 0) { sfx.dry(); reload(); return; }
  app.lastFire = now; app.ammo--;
  sfx.shot();
  const ch = $('crosshair'); ch.classList.add('kick'); setTimeout(() => ch.classList.remove('kick'), 80);
  const t = targetAtCrosshair();
  if (t?.rel === 'enemy') send({ t: 'shoot', target: t.player.id, head: t.head });
  else if (t?.rel === 'unknown') centerMsg("Can't tell who that is: set shirt colors", 1200);
  if (app.ammo === 0) setTimeout(reload, 250);
}

// ---------------------------------------------------------------- HUD effects
function hurt() {
  sfx.hurt();
  const f = $('dmg-flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  navigator.vibrate?.(80);
}

function hitmarker(kind) {
  const h = $('hitmarker'); h.className = ''; void h.offsetWidth; h.className = 'on ' + kind;
}

let centerTimer;
function centerMsg(text, ms) {
  $('center-msg').textContent = text;
  clearTimeout(centerTimer); centerTimer = setTimeout(() => { $('center-msg').textContent = ''; }, ms);
}

function feed(text, cls = '') {
  const d = document.createElement('div'); d.textContent = text; d.className = cls;
  $('killfeed').prepend(d); setTimeout(() => d.remove(), 5000);
  while ($('killfeed').children.length > 4) $('killfeed').lastChild.remove();
}

function renderScore() {
  const s = app.snap, m = me();
  if (!s || !m) return;
  let text = `${MODE_LABEL[s.mode]}`;
  if (s.mode === 'teams') {
    const sc = [0, 0]; s.players.forEach((p) => { sc[p.team] += p.kills; });
    text += `  ${RULES.TEAM_NAMES[0]} ${sc[0]} : ${sc[1]} ${RULES.TEAM_NAMES[1]}  /${s.limit}\nYou: ${RULES.TEAM_NAMES[m.team]}`;
  } else {
    text += `  K ${m.kills}  D ${m.deaths}${s.mode === 'practice' ? '' : `  /${s.limit}`}`;
  }
  $('hud-score').textContent = text;
}

function renderBoard(table) {
  const s = app.snap; if (!s) return;
  const rows = [...s.players].sort((a, b) => (s.mode === 'teams' ? a.team - b.team : 0) || b.kills - a.kills);
  table.innerHTML = `<tr><th>Player</th><th>K</th><th>D</th><th>HP</th></tr>` + rows.map((p) =>
    `<tr class="${p.id === app.myId ? 'me' : ''}"><td>${swatch(p.color).replace('class="swatch"', 'class="swatch" style="display:inline-block;vertical-align:middle"')} ${esc(p.name)}${s.mode === 'teams' ? ` · ${RULES.TEAM_NAMES[p.team]}` : ''}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.alive ? p.hp : '✖'}</td></tr>`).join('');
}

function renderEnd() {
  $('end').classList.remove('hidden');
  $('end-title').textContent = app.snap.winner;
  renderBoard($('end-table'));
  $('btn-lobby').classList.toggle('hidden', app.role !== 'host');
  $('end-wait').textContent = app.role === 'host' ? '' : 'Waiting for host…';
}

function drawOverlay() {
  const dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  g2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2d.clearRect(0, 0, W, H);
  if (app.snap?.phase !== 'playing') return;
  const COL = { enemy: '#ff3b3b', ally: '#4aa8ff', unknown: '#ffffff', down: '#888888' };
  g2d.lineWidth = 2; g2d.font = '600 12px ui-monospace, Menlo, monospace'; g2d.textAlign = 'center';
  for (const t of app.targets) {
    const [x, y, w, h] = t.box, c = Math.min(18, w / 4, h / 4);
    g2d.strokeStyle = g2d.fillStyle = COL[t.rel];
    g2d.beginPath();
    g2d.moveTo(x, y + c); g2d.lineTo(x, y); g2d.lineTo(x + c, y);
    g2d.moveTo(x + w - c, y); g2d.lineTo(x + w, y); g2d.lineTo(x + w, y + c);
    g2d.moveTo(x, y + h - c); g2d.lineTo(x, y + h); g2d.lineTo(x + c, y + h);
    g2d.moveTo(x + w - c, y + h); g2d.lineTo(x + w, y + h); g2d.lineTo(x + w, y + h - c);
    g2d.stroke();
    const label = t.player ? `${t.rel === 'ally' ? '◆ ' : ''}${t.player.name}${t.rel === 'down' ? ' (down)' : ''}` : '?';
    g2d.fillText(label, x + w / 2, Math.max(14, y - 6));
    if (t.player && t.rel === 'enemy') {   // small health bar above enemies
      const bw = Math.min(60, w), bx = x + w / 2 - bw / 2, by = Math.max(18, y - 4);
      g2d.fillStyle = 'rgba(0,0,0,.5)'; g2d.fillRect(bx, by, bw, 3);
      g2d.fillStyle = COL.enemy; g2d.fillRect(bx, by, bw * (t.player.hp / RULES.MAX_HP), 3);
    }
  }
}

function updateHud(now) {
  const m = me(); if (!m) return;
  const hp = m.alive ? m.hp : 0;
  $('hp-num').textContent = Math.round(hp);
  $('hp-fill').style.width = hp + '%';
  $('hp-fill').classList.toggle('low', hp <= 35);
  const vig = $('dmg-vignette');
  vig.style.opacity = m.alive ? ((1 - hp / RULES.MAX_HP) * 0.95).toFixed(2) : 0;
  vig.classList.toggle('critical', m.alive && hp <= 35);

  $('ammo-cur').textContent = app.ammo; $('ammo-max').textContent = WEAPON.MAG;
  $('ammo-num').classList.toggle('empty', app.ammo === 0);
  if (!app.reloading) $('reload-hint').textContent = app.ammo <= 3 ? (app.ammo ? 'LOW AMMO' : 'NO AMMO') : '';

  const t = m.alive ? targetAtCrosshair() : null;
  $('crosshair').className = t?.rel === 'enemy' ? 'enemy' : t?.rel === 'ally' ? 'ally' : '';
  $('target-name').textContent = t?.rel === 'enemy' ? t.player.name : '';

  const dead = !m.alive && app.snap.phase === 'playing';
  $('death').classList.toggle('hidden', !dead);
  if (dead) {
    const left = Math.max(0, RULES.RESPAWN_DELAY - (now - app.localDiedAt)) / 1000;
    $('death-by').textContent = m.killedBy ? `by ${m.killedBy}` : '';
    const spot = (m.spottedBy || []).map((id) => byId(id)?.name).filter(Boolean);
    $('death-timer').textContent = left > 0 ? `Respawn in ${left.toFixed(1)}s` : spot.length ? 'Respawn blocked' : 'Respawning…';
    $('death-seen').textContent = spot.length
      ? `Get out of sight to respawn. Seen by: ${spot.join(', ')}`
      : left > 0 ? 'You can only respawn where no opponent can see you.' : '';
  }
}

function frame(now) {
  if (app.snap && app.snap.phase !== 'lobby') {
    app.targets = identify();
    reportSeen(now);
    drawOverlay();
    updateHud(now);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- wiring
$('in-name').value = localStorage.getItem('arpp-name') || '';
if (params.get('room')) $('in-room').value = params.get('room').toUpperCase();
const pending = sessionStorage.getItem('arpp-msg');
if (pending) { menuMsg(pending); sessionStorage.removeItem('arpp-msg'); }
fillColorSelect();

$('btn-host').onclick = hostGame;
$('btn-join').onclick = () => joinGame($('in-room').value);
$('in-room').onkeydown = (e) => { if (e.key === 'Enter') joinGame($('in-room').value); };
$('btn-practice').onclick = practice;
$('btn-leave').onclick = () => leave();
$('btn-quit').onclick = () => leave();

$('sel-color').onchange = (e) => { app.profile.color = e.target.value; pushProfile(); };
$('sel-team').onchange = (e) => { app.profile.team = Number(e.target.value); pushProfile(); };
$('sel-mode').onchange = (e) => send({ t: 'settings', mode: e.target.value });
$('in-limit').onchange = (e) => send({ t: 'settings', limit: Number(e.target.value) });
$('btn-start').onclick = () => send({ t: 'start' });
$('btn-lobby').onclick = () => send({ t: 'lobby' });

$('btn-share').onclick = async () => {
  const url = new URL(location.href); url.searchParams.set('room', $('lobby-code').textContent);
  try {
    if (navigator.share) await navigator.share({ title: 'AR Pew Pew', url: url.toString() });
    else { await navigator.clipboard.writeText(url.toString()); $('btn-share').textContent = 'Copied!'; }
  } catch {}
};

$('btn-reload').onclick = (e) => { e.stopPropagation(); reload(); };
$('btn-board').onclick = (e) => { e.stopPropagation(); renderBoard($('board-table')); $('board').classList.remove('hidden'); };
$('btn-board-close').onclick = (e) => { e.stopPropagation(); $('board').classList.add('hidden'); };

// Tap anywhere on the HUD to fire.
$('screen-game').addEventListener('pointerdown', (e) => {
  if (e.target.closest('button, #board, #end, #death')) return;
  e.preventDefault();
  fire();
});
document.addEventListener('gesturestart', (e) => e.preventDefault());   // stop iOS pinch-zoom

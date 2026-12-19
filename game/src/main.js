// main.js — LAST LIGHT: The Pass Must Stay Open.
// A mountain air-mail and rescue service flown against an advancing
// storm. Six sorties, two routes north, fuel and damage that persist,
// repairs and upgrades between flights, and a graded debrief after
// every landing. Chase and cockpit cameras, keyboard, mouse and touch.

import { MISSIONS, VILLAGES, villageById, URGENCY_COLORS } from './missions.js';
import { terrainHeight, runwayEnds, runwayFrame, villageShelf, valleyCentre } from './world.js';
import { newFlightState, stepFlight, headingDeg, AIRCRAFT } from './flightPhysics.js';
import { windVector, stormState, planRoutes, fuelPrediction } from './stormFront.js';
import { drawScene } from './render3d.js';
import { drawHud, drawMinimap, panel, text, INK, GOLD } from './instruments.js';
import { gradeLanding, debriefSortie, medalsFor } from './debrief.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 720;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- career
const CAREER_KEY = 'lastlight-career-v1';
function loadCareer() {
  try {
    const raw = localStorage.getItem(CAREER_KEY);
    if (raw) return { credits: 200, unlocked: 1, best: {}, medals: [], upgrades: {}, supplied: {}, flights: 0, ...JSON.parse(raw) };
  } catch (e) { /* private mode: fly without a save */ }
  return { credits: 200, unlocked: 1, best: {}, medals: [], upgrades: {}, supplied: {}, flights: 0 };
}
const career = loadCareer();
function saveCareer() { try { localStorage.setItem(CAREER_KEY, JSON.stringify(career)); } catch (e) { /* ignore */ } }

// Persistent airframe: damage carries between sorties until repaired.
let airframeDamage = { engine: 0, wing: 0, gear: 0, tail: 0 };
const damageTotal = (d) => (d.engine + d.wing + d.gear + d.tail) / 4;

// ---------------------------------------------------------------- state
let screen = 'menu';           // menu | route | fly | debrief
let selected = 0;
let mission = MISSIONS[0];
let routeChoice = 'canyon';
let state = null;
let rings = [];
let beacon = null;
let sortie = null;             // per-flight bookkeeping
let result = null;
let cameraMode = 'chase';
let paused = false;
let buttons = [];
let keys = {};
let touchInput = {};
let demoMode = null;
let menuClock = 0;

// Idle backdrop state for menu / route / debrief screens.
const backdrop = newFlightState({ x: -900, z: -1600, alt: 980 }, 0.45);
backdrop.speed = 46; backdrop.throttle = 0.7; backdrop.fuel = 80;

function currentMission() { return MISSIONS[selected]; }

function setupSortie(m, route) {
  mission = m; routeChoice = route;
  const from = villageById(m.from), to = villageById(m.to);
  const ends = runwayEnds(from);
  state = newFlightState({ x: ends.ax, z: ends.az, alt: villageShelf(from) + 2 }, from.runway);
  state.fuel = m.fuel;
  state.damage = { ...airframeDamage };
  const midX = (from.x + to.x) / 2 + (route === 'ridge' ? 2600 : 500);
  const midZ = (from.z + to.z) / 2;
  rings = [];
  for (let i = 0; i < m.rings; i++) {
    const t = (i + 1) / (m.rings + 1);
    const x = lerp(lerp(from.x, midX, t), lerp(midX, to.x, t), t);
    const z = lerp(lerp(from.z, midZ, t), lerp(midZ, to.z, t), t);
    rings.push({
      x, z, alt: terrainHeight(x, z) + 300, r: 85,
      heading: Math.atan2(to.x - from.x, to.z - from.z), done: false, next: i === 0,
    });
  }
  beacon = m.search
    ? { x: midX - 2100, z: midZ + 700, found: false, revealed: false }
    : null;
  sortie = {
    elapsed: 0, airborne: false, touchdown: null, rollout: 0,
    ringsHit: 0, path: [], pathTimer: 0, message: '', messageT: 0,
    searched: false, finished: false,
  };
  cameraMode = 'chase'; paused = false;
  screen = 'fly';
}

function objectiveText() {
  if (!sortie.airborne) return `Throttle up (Shift), rotate at ${Math.round(AIRCRAFT.rotateSpeed * 3.6)} km/h, climb out of ${villageById(mission.from).name}.`;
  if (beacon && !beacon.found) return beacon.revealed
    ? 'Beacon smoke sighted — fly over the wreck to mark it, then land at Dunmore.'
    : 'Search west of the direct line for Tam\'s beacon smoke.';
  const nextRing = rings.find((r) => !r.done);
  if (nextRing) return `Thread the gold ring, then land at ${villageById(mission.to).name}.`;
  return `Land on the lit strip at ${villageById(mission.to).name}. Gentle sink, wings level.`;
}

// ---------------------------------------------------------------- input
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  startAudio();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  handleKey(e.code);
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
document.querySelectorAll('#touch button').forEach((btn) => {
  const k = btn.dataset.k;
  const on = (e) => { e.preventDefault(); touchInput[k] = true; startAudio(); };
  const off = (e) => { e.preventDefault(); touchInput[k] = false; };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
});
canvas.addEventListener('pointerdown', (e) => {
  startAudio();
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * W;
  const y = (e.clientY - rect.top) / rect.height * H;
  for (const b of buttons) {
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h && !b.disabled) { b.action(); return; }
  }
});

function handleKey(code) {
  if (screen === 'menu') {
    if (code === 'ArrowDown' || code === 'KeyS') selected = Math.min(MISSIONS.length - 1, selected + 1);
    if (code === 'ArrowUp' || code === 'KeyW') selected = Math.max(0, selected - 1);
    if (code === 'Enter' && selected < career.unlocked) { mission = currentMission(); screen = 'route'; }
    if (code === 'KeyR') repairAirframe();
  } else if (screen === 'route') {
    if (code === 'Digit1') setupSortie(mission, 'canyon');
    if (code === 'Digit2') setupSortie(mission, 'ridge');
    if (code === 'Escape') screen = 'menu';
  } else if (screen === 'fly') {
    if (code === 'KeyC') cameraMode = cameraMode === 'chase' ? 'cockpit' : 'chase';
    if (code === 'KeyP' || code === 'Escape') paused = !paused;
    if (code === 'KeyM') muted = !muted;
    if (code === 'KeyQ') { screen = 'menu'; }
  } else if (screen === 'debrief') {
    if (code === 'Enter') screen = 'menu';
    if (code === 'KeyR') { mission = currentMission(); screen = 'route'; }
  }
}

function readInput() {
  const k = (c) => keys[c] ? 1 : 0;
  return {
    pitch: (k('ArrowUp') || k('KeyW') || touchInput.down ? 1 : 0) - (k('ArrowDown') || k('KeyS') || touchInput.up ? 1 : 0),
    roll: (k('ArrowRight') || k('KeyD') || touchInput.right ? 1 : 0) - (k('ArrowLeft') || k('KeyA') || touchInput.left ? 1 : 0),
    yaw: k('KeyE') - k('KeyQ'),
    throttle: (k('ShiftLeft') || k('ShiftRight') || k('KeyR') || touchInput.throttleUp ? 1 : 0)
      - (k('ControlLeft') || k('KeyF') || touchInput.throttleDown ? 1 : 0),
    brake: !!keys['Space'],
  };
}

// Autopilot for the attract/demo mode and for gentle flight assist in
// demo screenshots: steers to the next ring or the destination strip.
function autopilotInput() {
  const target = rings.find((r) => !r.done) || villageById(mission.to);
  const wantAlt = rings.find((r) => !r.done)
    ? target.alt
    : villageShelf(villageById(mission.to)) + clamp(Math.hypot(target.x - state.x, target.z - state.z) * 0.16, 60, 620);
  const bearing = Math.atan2(target.x - state.x, target.z - state.z);
  let rel = Math.atan2(Math.sin(bearing - state.heading), Math.cos(bearing - state.heading));
  const altErr = wantAlt - state.alt;
  return {
    pitch: clamp(altErr / 260, -0.8, 0.8) - state.pitch * 1.4,
    roll: clamp(rel * 1.15 - state.roll * 0.85, -1, 1),
    yaw: clamp(rel * 0.4, -0.5, 0.5),
    throttle: state.speed < 42 ? 0.8 : state.speed > 50 ? -0.5 : 0,
    brake: false,
  };
}

// ---------------------------------------------------------------- audio
let audioCtx = null, engineOsc = null, engineGain = null, muted = false;
function startAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audioCtx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineGain = audioCtx.createGain(); engineGain.gain.value = 0;
    const filter = audioCtx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420;
    engineOsc.connect(filter).connect(engineGain).connect(audioCtx.destination);
    engineOsc.start();
  } catch (e) { audioCtx = null; }
}
function updateAudio() {
  if (!audioCtx || !engineOsc) return;
  const on = screen === 'fly' && !paused && !muted && state;
  engineGain.gain.value = on ? 0.015 + state.throttle * 0.05 : 0;
  if (on) engineOsc.frequency.value = 52 + state.throttle * 68 + state.speed * 0.35;
}
function chime(freq = 880) {
  if (!audioCtx || muted) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.12, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.5);
  o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.5);
}

// ---------------------------------------------------------------- economy
function repairCost() { return Math.round(damageTotal(airframeDamage) * 420); }
function repairAirframe() {
  const cost = repairCost();
  if (cost > 0 && career.credits >= cost) {
    career.credits -= cost;
    airframeDamage = { engine: 0, wing: 0, gear: 0, tail: 0 };
    saveCareer(); chime(660);
  }
}
const UPGRADES = [
  { id: 'engine', name: 'Uprated Engine', cost: 300, desc: '+14% thrust' },
  { id: 'tanks', name: 'Long-Range Tanks', cost: 260, desc: '−18% fuel burn' },
  { id: 'airframe', name: 'Reinforced Airframe', cost: 240, desc: 'Half landing damage' },
];
function buyUpgrade(u) {
  if (!career.upgrades[u.id] && career.credits >= u.cost) {
    career.credits -= u.cost; career.upgrades[u.id] = true; saveCareer(); chime(990);
  }
}

// ---------------------------------------------------------------- flying
function updateFlight(dt) {
  if (paused || sortie.finished) return;
  sortie.elapsed += dt;
  const storm = stormState(mission, sortie.elapsed, state.x, state.z);
  const wind = windVector(mission, storm.stormT);
  const groundAlt = terrainHeight(state.x, state.z);
  const input = demoMode ? autopilotInput() : readInput();

  const wasAirborne = sortie.airborne;
  const prevSink = state.verticalSpeed;
  stepFlight(state, input, {
    windX: wind.x, windZ: wind.z, turbulence: storm.turbulence,
    groundAlt: groundAlt + 1.5, upgrades: career.upgrades,
  }, dt);

  // ground roll steering and lift-off
  if (state.onGround) {
    state.heading += input.roll * dt * clamp(state.speed / 30, 0, 1) * 0.35;
    state.alt = groundAlt + 1.5;
    if (state.speed > AIRCRAFT.rotateSpeed && state.pitch > 0.04) {
      state.onGround = false; sortie.airborne = true;
      sortie.message = 'Airborne. The valley is yours.'; sortie.messageT = 3;
    }
  }

  // rings
  for (const ring of rings) {
    if (ring.done) continue;
    const d = Math.hypot(ring.x - state.x, ring.z - state.z, ring.alt - state.alt);
    if (d < ring.r) {
      ring.done = true; sortie.ringsHit++;
      const next = rings.find((r) => !r.done);
      rings.forEach((r) => { r.next = r === next; });
      sortie.message = `Ring threaded (${sortie.ringsHit}/${rings.length}) — bonus secured.`;
      sortie.messageT = 3; chime(1046);
    }
  }

  // search beacon
  if (beacon && !beacon.found) {
    const d = Math.hypot(beacon.x - state.x, beacon.z - state.z);
    if (d < 2800) beacon.revealed = true;
    if (d < 420 && state.alt - groundAlt < 650) {
      beacon.found = true; sortie.searched = true;
      sortie.message = 'Wreck marked. Tam is alive and waving — now land at Dunmore.';
      sortie.messageT = 4.5; chime(784);
    }
  }

  // storm and overspeed wear
  if (storm.exposure > 0.7 && sortie.airborne) {
    state.damage.wing = clamp(state.damage.wing + dt * 0.004, 0, 1);
    state.damage.tail = clamp(state.damage.tail + dt * 0.003, 0, 1);
  }
  if (state.speed > 66) state.damage.engine = clamp(state.damage.engine + dt * 0.01, 0, 1);

  // recorder
  sortie.pathTimer += dt;
  if (sortie.pathTimer > 0.6) {
    sortie.pathTimer = 0;
    sortie.path.push({ x: state.x, z: state.z, alt: state.alt });
    if (sortie.path.length > 900) sortie.path.shift();
  }
  if (sortie.messageT > 0) sortie.messageT -= dt;

  // touchdown / crash judgement
  const agl = state.alt - groundAlt;
  if (wasAirborne && !state.onGround && agl <= 2.2 && state.verticalSpeed <= 0.5) {
    judgeTouchdown(prevSink, groundAlt);
  }

  // rollout to a stop ends the sortie
  if (sortie.touchdown && state.onGround && state.speed < 4.5) {
    sortie.rollout += dt;
    if (sortie.rollout > 0.8) finishSortie(sortie.touchdown.outcome);
  }

  // clocks and tanks
  if (mission.timeLimit && sortie.elapsed > mission.timeLimit && !sortie.finished) {
    finishSortie('timeout');
  }
  if (state.fuel <= 0 && state.onGround && state.speed < 4 && sortie.airborne && !sortie.finished) {
    finishSortie('fuel');
  }
}

function judgeTouchdown(sink, groundAlt) {
  const to = villageById(mission.to);
  const frameTo = runwayFrame(to, state.x, state.z);
  let nearest = null, nearestFrame = null;
  for (const v of VILLAGES) {
    const f = runwayFrame(v, state.x, state.z);
    if (f.onStrip && f.lateral < 60 && (!nearestFrame || f.lateral < nearestFrame.lateral)) {
      nearest = v; nearestFrame = f;
    }
  }
  const onStrip = !!nearest;
  const frame = nearestFrame || frameTo;
  const rollDeg = Math.abs(state.roll * 180 / Math.PI);
  const pitchDeg = state.pitch * 180 / Math.PI;
  const landing = gradeLanding({
    speed: state.speed, sink, lateral: frame.lateral, rollDeg, pitchDeg, onStrip,
  });

  const wrecked = sink < -8.5 || state.speed > 56 || rollDeg > 38
    || (!onStrip && state.speed > 40) || (!onStrip && sink < -4.5);
  state.onGround = true;
  state.alt = groundAlt + 1.5;
  state.pitch = 0; state.roll *= 0.3;

  // damage from the arrival, halved by the reinforced airframe
  const severity = clamp((Math.abs(sink) - 2) / 7, 0, 1) * (career.upgrades.airframe ? 0.5 : 1);
  if (severity > 0.05 || wrecked) {
    state.damage.gear = clamp(state.damage.gear + severity * 0.8 + (wrecked ? 0.5 : 0), 0, 1);
    state.damage.wing = clamp(state.damage.wing + severity * 0.45, 0, 1);
    state.damage.tail = clamp(state.damage.tail + severity * 0.3, 0, 1);
    if (wrecked) state.damage.engine = clamp(state.damage.engine + 0.45, 0, 1);
  }

  let outcome;
  if (wrecked) outcome = 'crashed';
  else if (nearest && nearest.id === to.id && (!beacon || beacon.found)) outcome = 'delivered';
  else outcome = 'diverted';
  sortie.touchdown = {
    outcome, landing, sink, speed: state.speed, lateral: frame.lateral,
    stripName: nearest ? nearest.name : 'open ground',
    cause: state.stalled ? 'stall' : !onStrip ? 'terrain' : 'hard-landing',
  };
  sortie.message = outcome === 'crashed' ? 'She\'s down hard…' : `Touchdown at ${sortie.touchdown.stripName}. Roll her out.`;
  sortie.messageT = 4;
  if (wrecked) state.speed *= 0.25;
}

function finishSortie(outcome) {
  if (sortie.finished) return;
  sortie.finished = true;
  const to = villageById(mission.to);
  const td = sortie.touchdown;
  const res = {
    outcome,
    destination: outcome === 'diverted' && td ? td.stripName : to.name,
    landing: td ? td.landing : null,
    cause: td ? td.cause : (outcome === 'fuel' ? 'fuel' : 'timeout'),
    fuelLeft: state.fuel,
    ringsHit: sortie.ringsHit, ringsTotal: rings.length,
    damageTotal: damageTotal(state.damage),
    elapsed: sortie.elapsed,
    path: sortie.path,
    touchdown: td,
  };
  const debrief = debriefSortie(res);
  res.debrief = debrief;
  res.medals = medalsFor(res, mission);
  // economy and progression
  let earned = 0;
  if (outcome === 'delivered') {
    earned = Math.round(mission.reward * (0.55 + debrief.missionScore / 130)
      + sortie.ringsHit * 25 + res.medals.length * 30);
    career.supplied[to.id] = (career.supplied[to.id] || 0) + 1;
    const idx = MISSIONS.indexOf(mission);
    career.unlocked = Math.max(career.unlocked, Math.min(MISSIONS.length, idx + 2));
  } else if (outcome === 'diverted') earned = 40;
  res.earned = earned;
  career.credits += earned;
  career.flights += 1;
  const prevBest = career.best[mission.id] || 0;
  if (debrief.missionScore > prevBest) career.best[mission.id] = debrief.missionScore;
  for (const m of res.medals) if (!career.medals.includes(m)) career.medals.push(m);
  airframeDamage = { ...state.damage };
  saveCareer();
  result = res;
  screen = 'debrief';
  chime(outcome === 'delivered' ? 1318 : 392);
}

// ---------------------------------------------------------------- screens
function button(x, y, w, h, label, action, opts = {}) {
  buttons.push({ x, y, w, h, action, disabled: opts.disabled });
  ctx.save();
  ctx.fillStyle = opts.disabled ? 'rgba(40,46,56,0.75)' : opts.primary ? '#a83a32' : 'rgba(24,31,42,0.88)';
  ctx.strokeStyle = opts.primary ? '#ffd76a' : 'rgba(216,178,92,0.65)';
  ctx.lineWidth = opts.primary ? 2 : 1.3;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
  ctx.restore();
  text(ctx, label, x + w / 2, y + h / 2, opts.size || 16, opts.disabled ? 'rgba(243,230,200,0.4)' : INK, 'center', 700);
}

function drawBackdrop(dt) {
  menuClock += dt;
  backdrop.heading = 0.45 + Math.sin(menuClock * 0.05) * 0.35;
  backdrop.x = -900 + Math.sin(menuClock * 0.021) * 700;
  backdrop.z = -1400 + menuClock * 14 % 2600;
  backdrop.alt = 1010 + Math.sin(menuClock * 0.13) * 60;
  backdrop.roll = Math.sin(menuClock * 0.05) * 0.16;
  const m = currentMission();
  drawScene(ctx, {
    w: W, h: H, state: backdrop, mission: m, mode: 'chase',
    storm: stormState(m, 120, backdrop.x, backdrop.z),
    rings: [], target: villageById(m.to), beacon: null, time: menuClock,
  });
  ctx.fillStyle = 'rgba(10,14,20,0.42)';
  ctx.fillRect(0, 0, W, H);
}

function drawMenu(dt) {
  buttons = [];
  drawBackdrop(dt);
  text(ctx, 'LAST LIGHT', 64, 74, 64, INK, 'left', 800);
  text(ctx, 'THE PASS MUST STAY OPEN', 66, 118, 21, GOLD, 'left', 700);
  text(ctx, 'Mountain air-mail & rescue — six sorties against the storm', 66, 148, 16.5, '#d8e2da', 'left', 500);
  panel(ctx, 880, 40, 336, 104);
  text(ctx, `CREDITS  ${career.credits}`, 904, 66, 19, GOLD, 'left', 800);
  text(ctx, `Flights ${career.flights}   ·   Medals ${career.medals.length}`, 904, 94, 15, INK, 'left', 600);
  const dmg = Math.round(damageTotal(airframeDamage) * 100);
  text(ctx, `Airframe damage ${dmg}%`, 904, 120, 15, dmg > 25 ? '#ff8a75' : INK, 'left', 600);

  // mission list
  MISSIONS.forEach((m, i) => {
    const y = 196 + i * 74;
    const locked = i >= career.unlocked;
    const sel = i === selected;
    panel(ctx, 64, y, 620, 64);
    if (sel) { ctx.save(); ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.roundRect(64, y, 620, 64, 12); ctx.stroke(); ctx.restore(); }
    text(ctx, `${i + 1}. ${m.name}`, 88, y + 22, 20, locked ? 'rgba(243,230,200,0.45)' : INK, 'left', 800);
    text(ctx, `${villageById(m.from).name} → ${villageById(m.to).name}  ·  ${m.cargo}`, 88, y + 46, 14.5, locked ? 'rgba(243,230,200,0.4)' : '#cfe0d8', 'left', 500);
    ctx.save(); ctx.fillStyle = URGENCY_COLORS[m.urgency];
    ctx.beginPath(); ctx.roundRect(552, y + 12, 108, 24, 6); ctx.fill(); ctx.restore();
    text(ctx, locked ? 'LOCKED' : m.urgency, 606, y + 24.5, 12, '#171c24', 'center', 800);
    if (career.best[m.id]) text(ctx, `BEST ${career.best[m.id]}`, 606, y + 50, 13, GOLD, 'center', 700);
    buttons.push({ x: 64, y, w: 620, h: 64, disabled: locked, action: () => { selected = i; mission = m; screen = 'route'; } });
  });

  // detail + workshop
  const m = currentMission();
  panel(ctx, 716, 196, 500, 252);
  text(ctx, m.name.toUpperCase(), 744, 228, 24, INK, 'left', 800);
  wrapText(m.brief, 744, 262, 448, 17, '#e6ddc6', 24);
  text(ctx, `Skill: ${m.skill}`, 744, 340, 15.5, GOLD, 'left', 600);
  text(ctx, `Wind ${m.windFrom}° / ${Math.round(m.wind * 1.94)} kt   ·   Fuel ${m.fuel}%   ·   Reward ${m.reward} cr`, 744, 366, 15.5, INK, 'left', 600);
  if (m.timeLimit) text(ctx, `Time limit ${Math.floor(m.timeLimit / 60)}:${String(m.timeLimit % 60).padStart(2, '0')}`, 744, 414, 15.5, '#ff8a75', 'left', 700);
  button(908, 394, 280, 42, selected < career.unlocked ? 'PLAN THE ROUTE  →' : 'LOCKED', () => { mission = m; screen = 'route'; },
    { primary: true, disabled: selected >= career.unlocked });

  panel(ctx, 716, 462, 500, 178);
  text(ctx, 'WORKSHOP — repair & upgrades (damage persists)', 744, 488, 16, GOLD, 'left', 800);
  const cost = repairCost();
  button(744, 502, 216, 36, cost ? `REPAIR ALL — ${cost} cr` : 'AIRFRAME SOUND', repairAirframe,
    { disabled: !cost || career.credits < cost, size: 14 });
  UPGRADES.forEach((u, i) => {
    const owned = career.upgrades[u.id];
    const y = 546 + i * 30;
    text(ctx, `${owned ? '✓ fitted' : `${u.cost} cr`}  ${u.name} — ${u.desc}`,
      744, y + 11, 14.5, owned ? '#8fb996' : INK, 'left', 600);
    if (!owned) buttons.push({ x: 738, y, w: 452, h: 24, disabled: career.credits < u.cost, action: () => buyUpgrade(u) });
  });

  text(ctx, '↑↓ choose sortie · Enter plan route · In flight: WASD/arrows fly · Shift/Ctrl throttle · Q/E rudder · Space brake · C camera · P pause',
    W / 2, 688, 15, 'rgba(243,230,200,0.92)', 'center', 600);
}

function wrapText(str, x, y, maxW, size, color, lineH) {
  ctx.save();
  ctx.font = `500 ${size}px Georgia, serif`;
  const words = str.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxW && line) {
      text(ctx, line.trim(), x, yy, size, color, 'left', 500);
      line = ''; yy += lineH;
    }
    line += word + ' ';
  }
  if (line.trim()) text(ctx, line.trim(), x, yy, size, color, 'left', 500);
  ctx.restore();
  return yy;
}

function drawRoute(dt) {
  buttons = [];
  drawBackdrop(dt);
  const from = villageById(mission.from), to = villageById(mission.to);
  text(ctx, `${mission.name.toUpperCase()} — CHOOSE YOUR ROUTE`, 64, 66, 36, INK, 'left', 800);
  text(ctx, `${from.name} → ${to.name}  ·  ${mission.cargo}  ·  fuel aboard ${mission.fuel}%`, 66, 104, 18, '#d8e2da', 'left', 600);

  const storm = stormState(mission, 0, from.x, from.z);
  drawMinimap(ctx, {
    state: { x: from.x, z: from.z, heading: from.runway },
    mission, target: to, from, storm, route: routeChoice, villages: VILLAGES,
  }, 64, 140, 470);
  wrapText('The storm wall eats eastward all sortie. When it reaches the canyon, that route closes.',
    64, 632, 462, 15.5, '#e6ddc6', 22);

  const routes = planRoutes(from, to, mission, mission.fuel);
  routes.forEach((r, i) => {
    const y = 140 + i * 216;
    panel(ctx, 574, y, 642, 196);
    text(ctx, `${i + 1}. ${r.name.toUpperCase()}`, 606, y + 38, 25, i === 0 ? '#ffd76a' : '#8fd0c9', 'left', 800);
    text(ctx, r.note, 606, y + 72, 16.5, '#e6ddc6', 'left', 500);
    text(ctx, `${(r.dist / 1000).toFixed(1)} km   ·   ~${r.minutes.toFixed(1)} min   ·   fuel needed ${Math.round(r.fuelNeed)}%`,
      606, y + 108, 17, INK, 'left', 700);
    const verdictColor = r.verdict === 'COMFORTABLE' ? '#8fb996' : r.verdict === 'TIGHT' ? '#e8b07d' : '#ff8a75';
    text(ctx, `${r.verdict} — arrival margin ${Math.round(r.margin)}%`, 606, y + 140, 17, verdictColor, 'left', 800);
    text(ctx, i === 0 ? 'Turbulence & crosswind; closes when the storm arrives.' : 'Calmer air and a glide home; burns more fuel.',
      606, y + 168, 15, '#cfe0d8', 'left', 500);
    button(1010, y + 118, 174, 52, 'FLY IT  →', () => setupSortie(mission, r.id), { primary: true });
  });
  panel(ctx, 574, 580, 642, 84);
  const dmg = Math.round(damageTotal(airframeDamage) * 100);
  text(ctx, `Airframe damage carried in: ${dmg}%${dmg > 0 ? ' — repair in the workshop before you fly, or accept her as she is.' : ' — she is sound.'}`,
    606, 610, 16, dmg > 25 ? '#ff8a75' : INK, 'left', 600);
  text(ctx, 'Keys 1 / 2 choose a route · Esc back to sorties', 606, 640, 15, '#cfe0d8', 'left', 500);
  button(64, 664, 180, 42, '← SORTIES', () => { screen = 'menu'; });
}

function drawFly(dt) {
  buttons = [];
  updateFlight(dt);
  const to = villageById(mission.to), from = villageById(mission.from);
  const storm = stormState(mission, sortie.elapsed, state.x, state.z);
  const wind = windVector(mission, storm.stormT);
  drawScene(ctx, {
    w: W, h: H, state, mission, mode: cameraMode, storm,
    rings, target: to, beacon, time: sortie.elapsed,
  });
  drawHud(ctx, {
    w: W, h: H, state, mission, target: to, storm, wind, mode: cameraMode,
    prediction: fuelPrediction(state, to),
    objective: objectiveText(), groundAlt: terrainHeight(state.x, state.z),
  });
  drawMinimap(ctx, { state, mission, target: to, from, storm, route: routeChoice, villages: VILLAGES },
    W - 216, 96, 198);
  if (mission.timeLimit) {
    const left = Math.max(0, mission.timeLimit - sortie.elapsed);
    panel(ctx, W / 2 - 92, 128, 184, 40);
    text(ctx, `⏱ ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`,
      W / 2, 148, 21, left < 60 ? '#ff8a75' : INK, 'center', 800);
  }
  if (sortie.messageT > 0 && sortie.message) {
    panel(ctx, W / 2 - 330, H - 252, 660, 42);
    text(ctx, sortie.message, W / 2, H - 231, 17, INK, 'center', 700);
  }
  if (paused) {
    ctx.fillStyle = 'rgba(8,11,16,0.62)'; ctx.fillRect(0, 0, W, H);
    text(ctx, 'PAUSED', W / 2, H / 2 - 70, 52, INK, 'center', 800);
    text(ctx, 'WASD / arrows — pitch & bank · Shift/Ctrl — throttle · Q/E — rudder · Space — brake', W / 2, H / 2 - 8, 17, '#d8e2da', 'center', 500);
    text(ctx, 'C camera · P resume · Q abandon sortie', W / 2, H / 2 + 26, 17, '#d8e2da', 'center', 500);
    button(W / 2 - 130, H / 2 + 62, 260, 50, 'RESUME', () => { paused = false; }, { primary: true });
  }
}

function drawDebrief(dt) {
  buttons = [];
  drawBackdrop(dt);
  const r = result, d = r.debrief;
  panel(ctx, 120, 54, 1040, 612);
  const title = r.outcome === 'delivered' ? 'DELIVERY COMPLETE'
    : r.outcome === 'diverted' ? 'SAFE DIVERSION'
    : r.outcome === 'timeout' ? 'TOO LATE' : r.outcome === 'fuel' ? 'OUT OF FUEL' : 'SORTIE LOST';
  text(ctx, title, 164, 104, 42, r.outcome === 'delivered' ? '#ffd76a' : INK, 'left', 800);
  text(ctx, `${mission.name}  ·  ${mission.cargo}  ·  ${Math.floor(r.elapsed / 60)}:${String(Math.floor(r.elapsed % 60)).padStart(2, '0')} airborne`,
    166, 142, 17, '#cfe0d8', 'left', 600);
  let y = 182;
  for (const line of d.lines) y = wrapText(line, 166, y, 560, 18, '#e6ddc6', 26) + 30;
  text(ctx, `Next time: ${d.advice}`, 166, y + 6, 16.5, GOLD, 'left', 600);

  if (r.landing) {
    text(ctx, `LANDING — ${r.landing.label}  (${r.landing.score}/100)`, 166, 330, 20, INK, 'left', 800);
    const rows = [
      ['Touchdown speed', `${Math.round(r.touchdown.speed * 3.6)} km/h`, r.landing.parts.speed],
      ['Sink rate', `${Math.abs(r.touchdown.sink).toFixed(1)} m/s`, r.landing.parts.sink],
      ['Centreline', `${Math.round(r.touchdown.lateral)} m off`, r.landing.parts.centreline],
      ['Attitude', r.touchdown.stripName, r.landing.parts.attitude],
    ];
    rows.forEach(([label, value, score], i) => {
      const ry = 366 + i * 44;
      text(ctx, label, 166, ry, 16, INK, 'left', 600);
      text(ctx, value, 430, ry, 16, '#cfe0d8', 'right', 600);
      ctx.save();
      ctx.fillStyle = '#141a23'; ctx.beginPath(); ctx.roundRect(452, ry - 9, 220, 18, 6); ctx.fill();
      ctx.fillStyle = score >= 72 ? '#8fb996' : score >= 48 ? '#d8b25c' : '#c94f42';
      ctx.beginPath(); ctx.roundRect(452, ry - 9, 220 * score / 100, 18, 6); ctx.fill();
      ctx.restore();
      text(ctx, String(Math.round(score)), 692, ry, 16, INK, 'left', 800);
    });
  } else {
    text(ctx, 'No landing to grade — the valley kept her.', 166, 330, 18, '#ff8a75', 'left', 700);
  }
  text(ctx, `Fuel remaining ${Math.round(r.fuelLeft)}%   ·   Rings ${r.ringsHit}/${r.ringsTotal}   ·   Damage ${Math.round(r.damageTotal * 100)}%`,
    166, 562, 17, INK, 'left', 700);
  if (r.medals.length) text(ctx, `🏅 ${r.medals.join('   ·   ')}`, 166, 596, 17, GOLD, 'left', 800);

  // flight path graph
  panel(ctx, 760, 182, 356, 330);
  text(ctx, 'FLIGHT RECORDER', 784, 210, 15, GOLD, 'left', 800);
  const from = villageById(mission.from), to = villageById(mission.to);
  const gx = (wx) => 784 + (wx + 5200) / 11000 * 308;
  const gz = (wz) => 486 - wz / 15500 * 252;
  ctx.save();
  ctx.strokeStyle = 'rgba(216,178,92,0.35)'; ctx.setLineDash([4, 5]);
  ctx.beginPath(); ctx.moveTo(gx(from.x), gz(from.z)); ctx.lineTo(gx(to.x), gz(to.z)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.6;
  ctx.beginPath();
  r.path.forEach((p, i) => { if (i === 0) ctx.moveTo(gx(p.x), gz(p.z)); else ctx.lineTo(gx(p.x), gz(p.z)); });
  ctx.stroke();
  ctx.restore();
  for (const v of [from, to]) {
    ctx.fillStyle = v.id === to.id ? '#ffd76a' : INK;
    ctx.beginPath(); ctx.arc(gx(v.x), gz(v.z), 5, 0, 7); ctx.fill();
    text(ctx, v.name, gx(v.x) + 9, gz(v.z), 13, INK, 'left', 700);
  }
  text(ctx, 'N ↑', 1080, 210, 14, GOLD, 'center', 800);

  panel(ctx, 760, 528, 356, 98);
  text(ctx, `MISSION SCORE  ${d.missionScore}`, 938, 560, 24, INK, 'center', 800);
  text(ctx, d.rank, 938, 592, 17, GOLD, 'center', 800);
  text(ctx, r.earned ? `+${r.earned} credits` : 'No payment for this one', 938, 616, 15, '#cfe0d8', 'center', 600);

  button(166, 620 - 6, 250, 46, '← SORTIES', () => { screen = 'menu'; });
  button(436, 614, 250, 46, 'FLY IT AGAIN', () => { screen = 'route'; }, { primary: true });
}

// ---------------------------------------------------------------- demo
// Attract mode (?demo=cover|cockpit|route|debrief): the autopilot flies
// a real sortie so the game can show itself. Any key or click hands
// control back to the pilot.
function startDemo(kind) {
  demoMode = kind;
  if (kind === 'route') {
    selected = 4; mission = MISSIONS[4]; routeChoice = 'canyon'; screen = 'route';
    return;
  }
  if (kind === 'debrief') {
    selected = 2; mission = MISSIONS[2];
    const from = villageById(mission.from), to = villageById(mission.to);
    const path = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      path.push({
        x: lerp(from.x, to.x, t) + Math.sin(t * 5.2) * 620,
        z: lerp(from.z, to.z, t), alt: 900 + Math.sin(t * 3.1) * 320,
      });
    }
    const landing = gradeLanding({ speed: 31, sink: -1.4, lateral: 6, rollDeg: 3, pitchDeg: 6, onStrip: true });
    result = {
      outcome: 'delivered', destination: to.name, landing, cause: 'none',
      fuelLeft: 23, ringsHit: 3, ringsTotal: 3, damageTotal: 0.04,
      elapsed: 252, path, earned: 338,
      touchdown: { speed: 31, sink: -1.4, lateral: 6, stripName: to.name },
      medals: ['RING THREADER', 'NOT A SCRATCH'],
    };
    result.debrief = debriefSortie(result);
    screen = 'debrief';
    return;
  }
  const idx = kind === 'cockpit' ? 5 : 2;
  selected = idx;
  setupSortie(MISSIONS[idx], 'canyon');
  const from = villageById(mission.from), to = villageById(mission.to);
  const t = kind === 'cockpit' ? 0.52 : 0.38;
  state.z = lerp(from.z, to.z, t);
  state.x = valleyCentre(state.z) + 350;
  state.alt = terrainHeight(state.x, state.z) + (kind === 'cockpit' ? 430 : 520);
  state.heading = Math.atan2(to.x - state.x, to.z - state.z);
  state.speed = 46; state.throttle = 0.86; state.onGround = false;
  state.pitch = 0.03; state.roll = -0.14;
  rings.forEach((ring, i) => { if ((i + 1) / (rings.length + 1) < t) { ring.done = true; sortie.ringsHit++; } });
  const nextRing = rings.find((r) => !r.done);
  rings.forEach((r) => { r.next = r === nextRing; });
  sortie.airborne = true; sortie.elapsed = kind === 'cockpit' ? 210 : 150;
  if (kind === 'cockpit') {
    cameraMode = 'cockpit';
    state.fuel = 34;
    state.damage = { engine: 0.12, wing: 0.3, gear: 0.08, tail: 0.18 };
    sortie.message = 'Storm wall on the beam — canyon closing. Hold her steady.';
    sortie.messageT = 999;
  } else {
    sortie.message = 'Medicine aboard for Cinder Pass — thread the ring, beat the dark.';
    sortie.messageT = 999;
  }
}
const demoParam = new URLSearchParams(location.search).get('demo');
if (demoParam) startDemo(demoParam);
addEventListener('keydown', () => { if (demoMode && screen === 'fly') demoMode = null; }, { once: false });

// ---------------------------------------------------------------- loop
let lastT = performance.now();
function frame(now) {
  const dt = clamp((now - lastT) / 1000, 0, 0.05);
  lastT = now;
  if (screen === 'menu') drawMenu(dt);
  else if (screen === 'route') drawRoute(dt);
  else if (screen === 'fly') drawFly(dt);
  else if (screen === 'debrief') drawDebrief(dt);
  updateAudio();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

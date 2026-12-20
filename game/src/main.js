// main.js — LAST LIGHT: The Pass Must Stay Open.
// A mountain air-mail and rescue service flown against an advancing
// storm. Six sorties, two routes north, fuel and damage that persist,
// repairs and upgrades between flights, and a graded debrief after
// every landing. Chase and cockpit cameras, keyboard, mouse and touch.

import { MISSIONS, VILLAGES, villageById, URGENCY_COLORS } from './missions.js';
import { terrainHeight, runwayEnds, runwayFrame, villageShelf, valleyCentre, riverCentre } from './world.js';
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
// Village rescue state: deliveries you have made keep a village lit
// and supplied; a village never reached is still waiting in the dark.
function villageStatus(v) {
  const n = career.supplied[v.id] || 0;
  if (n >= 3) return `${v.name}: well supplied (${n} deliveries) — lights steady`;
  if (n >= 1) return `${v.name}: supplied ${n}× — holding on`;
  return `${v.name}: still waiting — no delivery yet`;
}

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
let menuClock = 0;
// Mouse steering: drag in flight to bank and pitch (touch pads too).
let dragSteer = null;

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
    // Ring altitude follows a smooth profile between the two shelves
    // (never below terrain + 300): departing a high village must not
    // demand a 800 m dive to the first ring (v3 playability fix).
    const profileAlt = lerp(villageShelf(from), villageShelf(to), t) + 270;
    rings.push({
      x, z, alt: Math.max(terrainHeight(x, z) + 300, profileAlt), r: 85,
      heading: Math.atan2(to.x - from.x, to.z - from.z), done: false, next: i === 0,
    });
  }
  beacon = m.search
    ? { x: midX - 2100, z: midZ + 700, found: false, revealed: false }
    : null;
  sortie = {
    elapsed: 0, airborne: false, touchdown: null, rollout: 0,
    ringsHit: 0, path: [], pathTimer: 0, message: '', messageT: 0,
    searched: false, finished: false, canyonWarned: false, divertedByStorm: false, maxAgl: 0,
    ringEvents: [],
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
  if (screen === 'fly' && !paused) dragSteer = { x0: x, y0: y, roll: 0, pitch: 0 };
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragSteer) return;
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * W;
  const y = (e.clientY - rect.top) / rect.height * H;
  dragSteer.roll = clamp((x - dragSteer.x0) / 190, -1, 1);
  dragSteer.pitch = clamp((dragSteer.y0 - y) / 170, -1, 1);
});
addEventListener('pointerup', () => { dragSteer = null; });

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
  const drag = dragSteer || { roll: 0, pitch: 0 };
  return {
    pitch: clamp((k('ArrowUp') || k('KeyW') || touchInput.down ? 1 : 0)
      - (k('ArrowDown') || k('KeyS') || touchInput.up ? 1 : 0) + drag.pitch, -1, 1),
    roll: clamp((k('ArrowRight') || k('KeyD') || touchInput.right ? 1 : 0)
      - (k('ArrowLeft') || k('KeyA') || touchInput.left ? 1 : 0) + drag.roll, -1, 1),
    yaw: k('KeyE') - k('KeyQ'),
    throttle: (k('ShiftLeft') || k('ShiftRight') || k('KeyR') || touchInput.throttleUp ? 1 : 0)
      - (k('ControlLeft') || k('KeyF') || touchInput.throttleDown ? 1 : 0),
    brake: !!keys['Space'],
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
  const input = readInput();

  // Route character is real: the canyon is rough and burns extra, the
  // ridge is calm. When the storm closes the canyon, staying in it
  // means severe turbulence, airframe wear and a forced diversion
  // decision — not just a warning label (v2 review).
  const inCanyon = routeChoice === 'canyon' && sortie.airborne;
  const canyonShut = inCanyon && storm.canyonClosed;
  if (canyonShut && !sortie.canyonWarned) {
    sortie.canyonWarned = true; sortie.divertedByStorm = true;
    sortie.message = 'The storm has shut the canyon — climb east to the ridge or turn back!';
    sortie.messageT = 6; chime(440);
  }
  const routeTurb = routeChoice === 'canyon' ? 1.45 : 0.55;
  const turbulence = storm.turbulence * routeTurb + (canyonShut ? 0.55 : 0);

  const wasAirborne = sortie.airborne;
  const prevSink = state.verticalSpeed;
  stepFlight(state, input, {
    windX: wind.x * (routeChoice === 'canyon' ? 1.25 : 0.85),
    windZ: wind.z * (routeChoice === 'canyon' ? 1.25 : 0.85),
    turbulence,
    burnMul: routeChoice === 'canyon' ? 1.14 : 1.0,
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
      sortie.ringEvents.push({ x: ring.x, z: ring.z, alt: ring.alt, t: sortie.elapsed });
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

  // storm and overspeed wear — worse if you insist on the closed canyon
  if (canyonShut) {
    state.damage.wing = clamp(state.damage.wing + dt * 0.008, 0, 1);
    state.damage.tail = clamp(state.damage.tail + dt * 0.006, 0, 1);
  }
  if (storm.exposure > 0.7 && sortie.airborne) {
    state.damage.wing = clamp(state.damage.wing + dt * 0.004, 0, 1);
    state.damage.tail = clamp(state.damage.tail + dt * 0.003, 0, 1);
  }
  if (state.speed > 66) state.damage.engine = clamp(state.damage.engine + dt * 0.01, 0, 1);

  // recorder
  sortie.pathTimer += dt;
  if (sortie.pathTimer > 0.6) {
    sortie.pathTimer = 0;
    sortie.path.push({
      x: state.x, z: state.z, alt: state.alt,
      speed: state.speed, fuel: state.fuel, t: sortie.elapsed,
    });
    if (sortie.path.length > 900) sortie.path.shift();
  }
  if (sortie.messageT > 0) sortie.messageT -= dt;

  // Touchdown / crash judgement. Only once she has genuinely climbed
  // away (AGL > 30 m): brushing rising ground during the take-off
  // climb is a scare, not a wreck (v2 fix).
  const agl = state.alt - groundAlt;
  if (sortie.airborne) sortie.maxAgl = Math.max(sortie.maxAgl, agl);
  if (wasAirborne && !state.onGround && sortie.maxAgl > 30 && agl <= 2.2 && state.verticalSpeed <= 0.5) {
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
    pitchDeg, rollDeg, x: state.x, z: state.z,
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
    ringEvents: sortie.ringEvents,
    route: routeChoice,
    divertedByStorm: sortie.divertedByStorm,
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
    rings: [], target: villageById(m.to), beacon: null, time: menuClock, supplied: career.supplied,
  });
  ctx.fillStyle = 'rgba(10,14,20,0.55)';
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
  text(ctx, (career.supplied[m.to] ? `${villageById(m.to).name}: supplied ${career.supplied[m.to]}×` : `${villageById(m.to).name}: still waiting`), 744, 392, 15, '#8fb996', 'left', 600);
  if (m.timeLimit) text(ctx, `Time limit ${Math.floor(m.timeLimit / 60)}:${String(m.timeLimit % 60).padStart(2, '0')}`, 744, 416, 15.5, '#ff8a75', 'left', 700);
  button(936, 394, 252, 42, selected < career.unlocked ? 'PLAN THE ROUTE  →' : 'LOCKED', () => { mission = m; screen = 'route'; },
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
  panel(ctx, 48, 34, 860, 86);
  text(ctx, `${mission.name.toUpperCase()} — CHOOSE YOUR ROUTE`, 72, 66, 34, INK, 'left', 800);
  text(ctx, `${from.name} → ${to.name}  ·  ${mission.cargo}  ·  fuel aboard ${mission.fuel}%  ·  ${villageStatus(to)}`, 74, 100, 16, '#d8e2da', 'left', 600);

  const storm = stormState(mission, 0, from.x, from.z);
  drawMinimap(ctx, {
    state: { x: from.x, z: from.z, heading: from.runway },
    mission, target: to, from, storm, route: routeChoice, villages: VILLAGES,
  }, 64, 140, 470);
  panel(ctx, 64, 620, 470, 40);
  text(ctx, 'The storm eats eastward — when it reaches the canyon, that route closes.',
    82, 640, 13.5, '#e6ddc6', 'left', 600);

  const routes = planRoutes(from, to, mission, mission.fuel, career.upgrades);
  routes.forEach((r, i) => {
    const y = 140 + i * 216;
    panel(ctx, 574, y, 642, 202);
    text(ctx, `${i + 1}. ${r.name.toUpperCase()}`, 606, y + 38, 25, i === 0 ? '#ffd76a' : '#8fd0c9', 'left', 800);
    wrapText(r.note, 606, y + 70, 560, 15.5, '#e6ddc6', 21);
    text(ctx, `${(r.dist / 1000).toFixed(1)} km   ·   ~${r.minutes.toFixed(1)} min   ·   fuel needed ${Math.round(r.fuelNeed)}%`,
      606, y + 120, 17, INK, 'left', 700);
    const verdictColor = r.verdict === 'COMFORTABLE' ? '#8fb996' : r.verdict === 'TIGHT' ? '#e8b07d' : '#ff8a75';
    text(ctx, `${r.verdict} — arrival margin ${Math.round(r.margin)}%`, 606, y + 152, 17, verdictColor, 'left', 800);
    text(ctx, i === 0 ? 'Rough air ×1.45 · fuel burn +14% · storm can shut it' : 'Calm air ×0.55 · normal burn · storm cannot shut it',
      606, y + 180, 15, '#cfe0d8', 'left', 600);
    button(1010, y + 118, 174, 52, 'FLY IT  →', () => setupSortie(mission, r.id), { primary: true });
  });
  panel(ctx, 574, 580, 642, 84);
  const dmg = Math.round(damageTotal(airframeDamage) * 100);
  text(ctx, `Airframe damage carried in: ${dmg}%${dmg > 0 ? ' — repair in the workshop before you fly, or accept her as she is.' : ' — she is sound.'}`,
    606, 610, 16, dmg > 25 ? '#ff8a75' : INK, 'left', 600);
  text(ctx, 'Keys 1 / 2 choose a route · Esc back to sorties', 606, 640, 15, '#cfe0d8', 'left', 500);
  button(64, 668, 180, 40, '← SORTIES', () => { screen = 'menu'; });
}

function drawFly(dt) {
  buttons = [];
  updateFlight(dt);
  const to = villageById(mission.to), from = villageById(mission.from);
  const storm = stormState(mission, sortie.elapsed, state.x, state.z);
  const wind = windVector(mission, storm.stormT);
  drawScene(ctx, {
    w: W, h: H, state, mission, mode: cameraMode, storm,
    rings, target: to, beacon, time: sortie.elapsed, supplied: career.supplied,
  });
  const nextRing = rings.find((r) => !r.done);
  const routeDist = nextRing
    ? Math.hypot(nextRing.x - state.x, nextRing.z - state.z)
      + Math.hypot(to.x - nextRing.x, to.z - nextRing.z)
    : null;
  drawHud(ctx, {
    w: W, h: H, state, mission, target: to, storm, wind, mode: cameraMode,
    prediction: fuelPrediction(state, to, { wind, route: routeChoice, upgrades: career.upgrades, routeDist }),
    objective: objectiveText(), groundAlt: terrainHeight(state.x, state.z),
  });
  drawMinimap(ctx, { state, mission, target: to, from, storm, route: routeChoice, villages: VILLAGES },
    W - 216, 96, 198);
  if (mission.timeLimit) {
    const left = Math.max(0, mission.timeLimit - sortie.elapsed);
    panel(ctx, 18, 92, 150, 40);
    text(ctx, `⏱ ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`,
      93, 112, 21, left < 60 ? '#ff8a75' : INK, 'center', 800, 'Arial, sans-serif');
  }
  if (sortie.messageT > 0 && sortie.message) {
    // Message band sits high, clear of the aeroplane and the ring.
    panel(ctx, W / 2 - 360, 128, 720, 40);
    text(ctx, sortie.message, W / 2, 148, 16.5, INK, 'center', 700);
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
  wrapText(`Next time: ${d.advice}`, 166, y + 6, 560, 16.5, GOLD, 23);

  if (r.landing) {
    text(ctx, `LANDING — ${r.landing.label}  (${r.landing.score}/100)`, 166, 330, 20, INK, 'left', 800);
    const rows = [
      ['Touchdown speed', `${Math.round(r.touchdown.speed * 3.6)} km/h`, r.landing.parts.speed],
      ['Sink rate', `${Math.abs(r.touchdown.sink).toFixed(1)} m/s`, r.landing.parts.sink],
      ['Centreline', `${Math.round(r.touchdown.lateral)} m off`, r.landing.parts.centreline],
      ['Attitude', `pitch ${r.touchdown.pitchDeg >= 0 ? '+' : ''}${r.touchdown.pitchDeg.toFixed(0)}° · bank ${Math.abs(r.touchdown.rollDeg).toFixed(0)}°`, r.landing.parts.attitude],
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
    166, 548, 17, INK, 'left', 700);
  text(ctx, villageStatus(villageById(mission.to)), 166, 574, 15, '#8fb996', 'left', 600);
  if (r.medals.length) text(ctx, `🏅 ${r.medals.join('  ·  ')}`, 166, 600, 13, GOLD, 'left', 800);

  // Flight recorder: map track (labels clamped inside the frame),
  // ring gates, touchdown point, then altitude / speed / fuel traces.
  panel(ctx, 760, 182, 356, 330);
  text(ctx, 'FLIGHT RECORDER', 784, 206, 15, GOLD, 'left', 800, 'Arial, sans-serif');
  text(ctx, r.route === 'ridge' ? 'RIDGE DETOUR' : 'CANYON ROUTE', 1092, 206, 11.5,
    r.route === 'ridge' ? '#8fd0c9' : '#ffd76a', 'right', 800, 'Arial, sans-serif');
  const from = villageById(mission.from), to = villageById(mission.to);
  const xs = [from.x, to.x, ...r.path.map((pt) => pt.x)];
  const zs = [from.z, to.z, ...r.path.map((pt) => pt.z)];
  const minX = Math.min(...xs) - 700, maxX = Math.max(...xs) + 700;
  const minZ = Math.min(...zs) - 700, maxZ = Math.max(...zs) + 700;
  const gx = (wx) => 792 + (wx - minX) / Math.max(1, maxX - minX) * 292;
  const gz = (wz) => 404 - (wz - minZ) / Math.max(1, maxZ - minZ) * 168;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(776, 220, 324, 196, 8); ctx.clip();
  ctx.fillStyle = 'rgba(20,28,38,0.65)';
  ctx.beginPath(); ctx.roundRect(776, 220, 324, 196, 8); ctx.fill();
  // the river winding through the recorder chart, under the track
  ctx.strokeStyle = 'rgba(110,196,220,0.55)'; ctx.lineWidth = 2;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let wz = minZ - 400; wz <= maxZ + 400; wz += 360) {
    const rx = gx(riverCentre(wz)), rz = gz(wz);
    if (wz === minZ - 400) ctx.moveTo(rx, rz); else ctx.lineTo(rx, rz);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(216,178,92,0.35)'; ctx.setLineDash([4, 5]);
  ctx.beginPath(); ctx.moveTo(gx(from.x), gz(from.z)); ctx.lineTo(gx(to.x), gz(to.z)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.6;
  ctx.beginPath();
  r.path.forEach((pt, i) => { if (i === 0) ctx.moveTo(gx(pt.x), gz(pt.z)); else ctx.lineTo(gx(pt.x), gz(pt.z)); });
  ctx.stroke();
  // ring gates actually threaded
  for (const ev of r.ringEvents || []) {
    ctx.strokeStyle = '#8fd0c9'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(gx(ev.x), gz(ev.z), 6, 0, 7); ctx.stroke();
  }
  // touchdown point: a gold starburst with a tick when she arrived,
  // a red cross only when the sortie was lost (v4 review fix — success
  // must not wear a failure mark)
  if (r.touchdown && r.touchdown.x != null) {
    const tx = gx(r.touchdown.x), ty = gz(r.touchdown.z);
    if (r.outcome === 'delivered' || r.outcome === 'diverted') {
      ctx.save();
      ctx.fillStyle = 'rgba(255,215,106,0.28)';
      ctx.beginPath(); ctx.arc(tx, ty, 12, 0, 7); ctx.fill();
      ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(tx, ty, 9, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#a8dcb2'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx - 5.5, ty + 0.5); ctx.lineTo(tx - 1.5, ty + 4.5); ctx.lineTo(tx + 6, ty - 4.5);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.strokeStyle = '#ff8a75'; ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(tx - 7, ty - 7); ctx.lineTo(tx + 7, ty + 7);
      ctx.moveTo(tx + 7, ty - 7); ctx.lineTo(tx - 7, ty + 7); ctx.stroke();
    }
  }
  ctx.restore();
  for (const v of [from, to]) {
    ctx.fillStyle = v.id === to.id ? '#ffd76a' : INK;
    ctx.beginPath(); ctx.arc(gx(v.x), gz(v.z), 5, 0, 7); ctx.fill();
    ctx.save(); ctx.font = '700 12.5px Arial, sans-serif';
    const tw = ctx.measureText(v.name).width; ctx.restore();
    const lx = clamp(gx(v.x), 784 + tw / 2, 1092 - tw / 2);
    // v6: when the touchdown marker lands beside the destination dot,
    // push its label further clear so marker, dot and name never stack.
    const tdNear = r.touchdown && r.touchdown.x != null
      && Math.hypot(gx(r.touchdown.x) - gx(v.x), gz(r.touchdown.z) - gz(v.z)) < 34;
    const ly = clamp(v.id === to.id ? gz(v.z) - (tdNear ? 34 : 20) : gz(v.z) + 20, 238, 404);
    ctx.fillStyle = 'rgba(10,14,20,0.72)';
    ctx.beginPath(); ctx.roundRect(lx - tw / 2 - 5, ly - 9, tw + 10, 18, 5); ctx.fill();
    text(ctx, v.name, lx, ly, 12.5, v.id === to.id ? GOLD : INK, 'center', 700, 'Arial, sans-serif');
  }
  text(ctx, 'N ↑', 1084, 234, 13, GOLD, 'center', 800, 'Arial, sans-serif');
  // traces: altitude, speed, fuel over the sortie. Speed carries its
  // peak and average (v4), computed from the recorded path itself.
  const first = r.path[0] || {}, last = r.path[r.path.length - 1] || {};
  const speeds = r.path.map((pt) => (pt.speed || 0) * 3.6);
  const spdMax = speeds.length ? Math.max(...speeds) : 0;
  const spdAvg = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  const traces = [
    ['ALT m', '#8fd0c9', (pt) => pt.alt / 2600, `${Math.round(first.alt || 0)}→${Math.round(last.alt || 0)}`],
    ['SPD km/h', '#ffd76a', (pt) => (pt.speed || 0) / 80, `max ${Math.round(spdMax)} · avg ${Math.round(spdAvg)}`],
    ['FUEL %', '#8fb996', (pt) => (pt.fuel != null ? pt.fuel : 100) / 100, `${Math.round(first.fuel ?? 100)}→${Math.round(last.fuel ?? 100)}`],
  ];
  traces.forEach(([label, color, fn, range], ti) => {
    const ty = 436 + ti * 26;
    text(ctx, label, 784, ty + 7, 9.5, color, 'left', 800, 'Arial, sans-serif');
    // v5: the graph ends at x=988 and the value column is right-
    // aligned at 1096, so the trace's right end can never run under
    // the max/avg text the way it did in v4. Clear air between them.
    ctx.save();
    ctx.fillStyle = 'rgba(20,28,38,0.8)';
    ctx.beginPath(); ctx.roundRect(842, ty, 146, 15, 4); ctx.fill();
    if (r.path.length > 1) {
      if (label === 'SPD km/h') { // dashed average line under the trace
        const ay = ty + 13 - clamp(spdAvg / 3.6 / 80, 0, 1) * 11;
        ctx.strokeStyle = 'rgba(255,215,106,0.45)'; ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(844, ay); ctx.lineTo(986, ay); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = color; ctx.lineWidth = 1.9;
      ctx.beginPath();
      r.path.forEach((pt, i) => {
        const x = 844 + i / (r.path.length - 1) * 142;
        const yy = ty + 13 - clamp(fn(pt), 0, 1) * 11;
        if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      });
      ctx.stroke();
      // end-of-trace dot, inside the graph frame
      const lastPt = r.path[r.path.length - 1];
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(986, ty + 13 - clamp(fn(lastPt), 0, 1) * 11, 2.6, 0, 7);
      ctx.fill();
    }
    ctx.restore();
    text(ctx, range, 1096, ty + 7, 10, color, 'right', 700, 'Arial, sans-serif');
  });

  panel(ctx, 760, 528, 356, 98);
  text(ctx, `MISSION SCORE  ${d.missionScore}`, 938, 560, 24, INK, 'center', 800);
  text(ctx, d.rank, 938, 592, 17, GOLD, 'center', 800);
  text(ctx, r.earned ? `+${r.earned} credits` : 'No payment for this one', 938, 616, 15, '#cfe0d8', 'center', 600);

  button(166, 620 - 6, 250, 46, '← SORTIES', () => { screen = 'menu'; });
  button(436, 614, 250, 46, 'FLY IT AGAIN', () => { screen = 'route'; }, { primary: true });
}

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

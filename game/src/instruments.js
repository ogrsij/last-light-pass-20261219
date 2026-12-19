// instruments.js — the panel and the HUD.
// Round gauges with needles for speed, altitude, heading and climb; a
// fuel bar with the arrival prediction beside it; airframe damage by
// part; wind, storm and mission state. Everything the pilot must
// decide with is on screen, sized to read at a glance when shrunk.

import { headingDeg, compassPoint } from './flightPhysics.js';
import { URGENCY_COLORS } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const INK = '#f3e6c8';
export const GOLD = '#d8b25c';
export const PANEL = 'rgba(18,23,31,0.82)';

export function panel(ctx, x, y, w, h, r = 12) {
  ctx.save();
  ctx.fillStyle = PANEL;
  ctx.strokeStyle = 'rgba(216,178,92,0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); ctx.stroke();
  ctx.restore();
}

export function text(ctx, str, x, y, size = 16, color = INK, align = 'left', weight = 600, font = 'Georgia, serif') {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
  ctx.restore();
}

function gauge(ctx, cx, cy, r, frac, label, value, danger) {
  ctx.save();
  ctx.fillStyle = '#141a23';
  ctx.strokeStyle = danger ? '#c94f42' : 'rgba(216,178,92,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
    ctx.strokeStyle = 'rgba(243,230,200,0.75)'; ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
    ctx.lineTo(cx + Math.cos(a) * r * 0.93, cy + Math.sin(a) * r * 0.93);
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = danger ? '#ff6a55' : '#ffd76a'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78); ctx.stroke();
  ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 7); ctx.fill();
  text(ctx, label, cx, cy + r * 0.66, 9.5, 'rgba(243,230,200,0.85)', 'center', 700);
  text(ctx, value, cx, cy + r * 0.2, 15, INK, 'center', 700);
  ctx.restore();
}

function attitude(ctx, cx, cy, r, state) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(state.roll);
  const pitchPx = clamp(state.pitch, -0.6, 0.6) * r * 1.5;
  ctx.fillStyle = '#5d84a8'; ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#7a5c3e'; ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#f3e6c8'; ctx.fillRect(-r * 1.6, pitchPx - 1.4, r * 3.2, 2.8);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(216,178,92,0.9)'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.18, cy); ctx.lineTo(cx, cy + r * 0.14);
  ctx.lineTo(cx + r * 0.18, cy); ctx.lineTo(cx + r * 0.62, cy);
  ctx.stroke();
  text(ctx, 'ATTITUDE', cx, cy + r + 13, 10.5, 'rgba(243,230,200,0.8)', 'center', 700);
  ctx.restore();
}

export function drawHud(ctx, view) {
  const { w, h, state, mission, target, prediction, storm, wind, objective, mode } = view;
  const deg = headingDeg(state);
  const kmh = Math.round(state.speed * 3.6);
  const agl = Math.max(0, Math.round(state.alt - view.groundAlt));

  // top mission strip
  panel(ctx, 18, 16, 404, 64);
  text(ctx, `${mission.name.toUpperCase()}  ·  ${mission.cargo}`, 34, 38, 16, INK, 'left', 700);
  text(ctx, objective, 34, 62, 13.5, '#cfe0d8', 'left', 500);
  ctx.save();
  ctx.fillStyle = URGENCY_COLORS[mission.urgency];
  ctx.beginPath(); ctx.roundRect(338, 25, 72, 22, 6); ctx.fill();
  ctx.restore();
  text(ctx, mission.urgency, 374, 36.5, 11, '#171c24', 'center', 800);

  // top-right: wind, storm, clock
  panel(ctx, w - 318, 16, 300, 64);
  text(ctx, `WIND ${String(mission.windFrom).padStart(3, '0')}° / ${Math.round(wind.strength * 1.94)} KT`, w - 300, 38, 15.5, INK, 'left', 700);
  const stormLabel = storm.canyonClosed ? 'CANYON CLOSED BY STORM' : storm.exposure > 0.55 ? 'STORM WALL CLOSE' : 'STORM APPROACHING';
  text(ctx, stormLabel, w - 300, 62, 14, storm.canyonClosed ? '#ff8a75' : '#cfe0d8', 'left', 600);

  // compass tape, top centre
  panel(ctx, w / 2 - 158, 16, 316, 46);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(w / 2 - 158, 16, 316, 46, 12); ctx.clip();
  for (let d = -60; d <= 60; d += 15) {
    const hd = ((Math.round(deg / 15) * 15 + d) % 360 + 360) % 360;
    const x = w / 2 + (hd - deg + ((hd - deg > 180) ? -360 : (hd - deg < -180) ? 360 : 0)) * 3.1;
    const label = hd % 90 === 0 ? compassPoint(hd) : String(Math.round(hd / 10)).padStart(2, '0');
    text(ctx, label, x, 34, hd % 90 === 0 ? 16 : 12.5, hd % 90 === 0 ? GOLD : 'rgba(243,230,200,0.75)', 'center', 700);
    ctx.fillStyle = 'rgba(243,230,200,0.6)'; ctx.fillRect(x - 0.8, 48, 1.6, 7);
  }
  ctx.restore();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath(); ctx.moveTo(w / 2 - 8, 16); ctx.lineTo(w / 2 + 8, 16); ctx.lineTo(w / 2, 28); ctx.closePath(); ctx.fill();
  text(ctx, `${String(Math.round(deg)).padStart(3, '0')}°`, w / 2, 76, 15, INK, 'center', 700);

  // bottom instrument cluster
  const by = mode === 'cockpit' ? h - 118 : h - 132;
  panel(ctx, 18, by - 58, 560, 178);
  gauge(ctx, 96, by + 22, 52, state.speed / 80, 'SPEED KM/H', String(kmh), state.stalled);
  gauge(ctx, 216, by + 22, 52, clamp(state.alt / 2600, 0, 1), 'ALTITUDE M', String(Math.round(state.alt)), false);
  attitude(ctx, 336, by + 22, 50, state);
  gauge(ctx, 452, by + 22, 52, clamp((state.verticalSpeed + 12) / 24, 0, 1), 'CLIMB M/S', state.verticalSpeed.toFixed(1), state.verticalSpeed < -6);
  text(ctx, `AGL ${agl} m`, 96, by + 96, 13, '#cfe0d8', 'center', 600);
  text(ctx, `THR ${Math.round(state.throttle * 100)}%`, 216, by + 96, 13, '#cfe0d8', 'center', 600);
  text(ctx, state.stalled ? 'STALL!' : `${state.gForce.toFixed(1)} G`, 452, by + 96, 13, state.stalled ? '#ff6a55' : '#cfe0d8', 'center', 700);

  // bottom-right: fuel, prediction, damage
  panel(ctx, w - 398, by - 58, 380, 178);
  text(ctx, 'FUEL', w - 376, by - 34, 13, GOLD, 'left', 800);
  ctx.save();
  ctx.fillStyle = '#141a23'; ctx.beginPath(); ctx.roundRect(w - 376, by - 22, 240, 20, 6); ctx.fill();
  ctx.fillStyle = state.fuel < 18 ? '#c94f42' : state.fuel < 38 ? '#d97b4f' : '#8fb996';
  ctx.beginPath(); ctx.roundRect(w - 376, by - 22, 240 * clamp(state.fuel / 100, 0, 1), 20, 6); ctx.fill();
  ctx.restore();
  text(ctx, `${Math.round(state.fuel)}%`, w - 118, by - 12, 17, INK, 'left', 800);
  const arr = prediction.arrivalFuel;
  text(ctx, `ARRIVAL FUEL AT ${target.name.toUpperCase()}: ${Math.round(arr)}%`, w - 376, by + 22, 14.5,
    arr < 4 ? '#ff8a75' : arr < 16 ? '#e8b07d' : '#cfe0d8', 'left', 700);
  text(ctx, `${(prediction.dist / 1000).toFixed(1)} km  ·  ETA ${Math.floor(prediction.seconds / 60)}:${String(Math.floor(prediction.seconds % 60)).padStart(2, '0')}`,
    w - 376, by + 46, 14, '#cfe0d8', 'left', 500);
  // damage by part
  const parts = [['ENGINE', state.damage.engine], ['WING', state.damage.wing], ['GEAR', state.damage.gear], ['TAIL', state.damage.tail]];
  parts.forEach(([label, dmg], i) => {
    const x = w - 376 + i * 92;
    text(ctx, label, x, by + 74, 10.5, 'rgba(243,230,200,0.8)', 'left', 700);
    ctx.save();
    ctx.fillStyle = '#141a23'; ctx.fillRect(x, by + 84, 78, 9);
    ctx.fillStyle = dmg > 0.55 ? '#c94f42' : dmg > 0.2 ? '#d97b4f' : '#8fb996';
    ctx.fillRect(x, by + 84, 78 * clamp(1 - dmg, 0, 1), 9);
    ctx.restore();
  });

  // warnings, centre
  const warnings = [];
  if (state.stalled) warnings.push('STALL — NOSE DOWN, POWER ON');
  if (state.fuel <= 0) warnings.push('ENGINE DEAD — GLIDE TO A STRIP');
  else if (state.fuel < 12) warnings.push('LOW FUEL');
  if (storm.canyonClosed) warnings.push('CANYON ROUTE CLOSED');
  warnings.slice(0, 2).forEach((msg, i) => {
    const y = 118 + i * 34;
    panel(ctx, w / 2 - 210, y - 15, 420, 30, 8);
    text(ctx, msg, w / 2, y, 15.5, '#ffb09a', 'center', 800);
  });

  // target direction arrow at screen edge of the compass
  const bearing = Math.atan2(target.x - state.x, target.z - state.z) * 180 / Math.PI;
  let rel = ((bearing - deg + 540) % 360) - 180;
  const ax = w / 2 + clamp(rel, -58, 58) * 3.1;
  ctx.save();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath(); ctx.moveTo(ax, 88); ctx.lineTo(ax - 7, 100); ctx.lineTo(ax + 7, 100); ctx.closePath(); ctx.fill();
  ctx.restore();
  text(ctx, target.name.toUpperCase(), ax, 112, 11.5, GOLD, 'center', 800);
}

export function drawMinimap(ctx, view, x, y, size) {
  const { state, mission, target, from, storm, route } = view;
  panel(ctx, x, y, size, size, 12);
  const scale = size / 17000;
  const px = (wx) => x + size / 2 + (wx - 400) * scale;
  const pz = (wz) => y + size - 14 - wz * scale;
  // storm shading west of the wall
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 12); ctx.clip();
  ctx.fillStyle = 'rgba(52,56,74,0.75)';
  ctx.fillRect(x, y, clamp(px(storm.wallX) - x, 0, size), size);
  ctx.strokeStyle = 'rgba(200,205,225,0.8)'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(px(storm.wallX), y); ctx.lineTo(px(storm.wallX), y + size); ctx.stroke();
  ctx.setLineDash([]);
  // routes
  const midCanyon = { x: (from.x + target.x) / 2 + 500, z: (from.z + target.z) / 2 };
  const midRidge = { x: (from.x + target.x) / 2 + 2600, z: (from.z + target.z) / 2 };
  const drawRoute = (mid, chosen, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = chosen ? 3.4 : 1.8;
    ctx.setLineDash(chosen ? [] : [6, 6]);
    ctx.beginPath(); ctx.moveTo(px(from.x), pz(from.z));
    ctx.quadraticCurveTo(px(mid.x), pz(mid.z), px(target.x), pz(target.z)); ctx.stroke();
    ctx.setLineDash([]);
  };
  drawRoute(midCanyon, route === 'canyon', route === 'canyon' ? '#ffd76a' : 'rgba(255,215,106,0.5)');
  drawRoute(midRidge, route === 'ridge', route === 'ridge' ? '#8fd0c9' : 'rgba(143,208,201,0.5)');
  // villages
  for (const v of view.villages) {
    ctx.fillStyle = v.id === target.id ? '#ffd76a' : v.id === from.id ? '#f3e6c8' : 'rgba(243,230,200,0.55)';
    ctx.beginPath(); ctx.arc(px(v.x), pz(v.z), v.id === target.id ? 5 : 3.4, 0, 7); ctx.fill();
  }
  const labelSide = (wx) => px(wx) > x + size - 86 ? ['right', -9] : ['left', 9];
  const [tAlign, tOff] = labelSide(target.x);
  const [fAlign, fOff] = labelSide(from.x);
  text(ctx, target.name, px(target.x) + tOff, pz(target.z), 12, GOLD, tAlign, 700);
  text(ctx, from.name, px(from.x) + fOff, pz(from.z), 12, INK, fAlign, 600);
  // aeroplane
  ctx.save();
  ctx.translate(px(state.x), pz(state.z));
  ctx.rotate(state.heading);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  text(ctx, 'STORM', x + 12, y + 16, 11, 'rgba(220,226,240,0.9)', 'left', 800);
  text(ctx, 'N ↑', x + size - 26, y + 16, 12, GOLD, 'center', 800);
}

// instruments.js — the panel and the HUD.
// Round gauges with needles for speed, altitude, heading and climb; a
// fuel bar with the arrival prediction beside it; airframe damage by
// part; wind, storm and mission state. Everything the pilot must
// decide with is on screen, sized to read at a glance when shrunk.
// v5: the chart shows the country itself — cached mountain relief,
// the meandering river, the storm danger area — under the routes.

import { headingDeg, compassPoint } from './flightPhysics.js';
import { URGENCY_COLORS } from './missions.js';
import { terrainHeight, riverCentre } from './world.js';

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
  // v4 bezel depth: drop shadow, metal ring with a lit upper arc and a
  // recessed face, so each gauge sits in the panel
  ctx.fillStyle = 'rgba(4,7,11,0.55)';
  ctx.beginPath(); ctx.arc(cx + 2.5, cy + 4, r + 2.5, 0, 7); ctx.fill();
  const ring = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  ring.addColorStop(0, danger ? '#8c3a32' : '#8a6f38');
  ring.addColorStop(0.45, danger ? '#5e2822' : '#57451f');
  ring.addColorStop(1, '#2c2413');
  ctx.fillStyle = ring;
  ctx.beginPath(); ctx.arc(cx, cy, r + 2.5, 0, 7); ctx.fill();
  const face = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.15, cx, cy, r);
  face.addColorStop(0, '#232c39'); face.addColorStop(0.7, '#141a23'); face.addColorStop(1, '#0b1017');
  ctx.fillStyle = face;
  ctx.strokeStyle = danger ? '#c94f42' : 'rgba(216,178,92,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,230,190,0.5)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(cx, cy, r + 1.2, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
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
  // label at the top inside the bezel, value in its own window below
  // the hub: the needle never crosses either (review fix).
  ctx.fillStyle = 'rgba(10,14,20,0.85)';
  ctx.beginPath(); ctx.roundRect(cx - r * 0.52, cy - r * 0.78, r * 1.04, r * 0.3, 4); ctx.fill();
  text(ctx, label, cx, cy - r * 0.62, 9.5, 'rgba(243,230,200,0.92)', 'center', 700, 'Arial, sans-serif');
  ctx.fillStyle = 'rgba(10,14,20,0.88)';
  ctx.beginPath(); ctx.roundRect(cx - r * 0.42, cy + r * 0.3, r * 0.84, r * 0.42, 4); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.45)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(cx - r * 0.42, cy + r * 0.3, r * 0.84, r * 0.42, 4); ctx.stroke();
  text(ctx, value, cx, cy + r * 0.52, 15, INK, 'center', 700, 'Arial, sans-serif');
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
  text(ctx, 'ATTITUDE', cx, cy + r + 13, 10.5, 'rgba(243,230,200,0.8)', 'center', 700, 'Arial, sans-serif');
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
    const rel = hd - deg + ((hd - deg > 180) ? -360 : (hd - deg < -180) ? 360 : 0);
    const x = w / 2 + rel * 3.1;
    // v4: never draw a half-cut number at the tape's edge — labels fade
    // out and vanish before the frame instead of clipping mid-digit
    const edge = Math.abs(rel);
    if (edge > 44) continue;
    const alpha = edge > 36 ? 1 - (edge - 36) / 8 : 1;
    const label = hd % 90 === 0 ? compassPoint(hd) : String(Math.round(hd / 10)).padStart(2, '0');
    ctx.save(); ctx.globalAlpha = alpha;
    text(ctx, label, x, 39, hd % 90 === 0 ? 16 : 12.5, hd % 90 === 0 ? GOLD : 'rgba(243,230,200,0.75)', 'center', 700);
    ctx.fillStyle = 'rgba(243,230,200,0.6)'; ctx.fillRect(x - 0.8, 51, 1.6, 6);
    ctx.restore();
  }
  ctx.restore();
  // v6: smaller lubber triangle with a dark outline, lifted clear of
  // the cardinal letters so E/W/N/S never touch it.
  ctx.fillStyle = '#ffd76a';
  ctx.strokeStyle = 'rgba(10,14,20,0.85)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(w / 2 - 6.5, 15); ctx.lineTo(w / 2 + 6.5, 15); ctx.lineTo(w / 2, 25); ctx.closePath();
  ctx.fill(); ctx.stroke();
  text(ctx, `${String(Math.round(deg)).padStart(3, '0')}°`, w / 2, 76, 15, INK, 'center', 700);

  // bottom instrument cluster (clear margin above the screen edge;
  // slimmer and more translucent so the ring is not buried behind it)
  const by = mode === 'cockpit' ? h - 132 : h - 146;
  ctx.save(); ctx.globalAlpha = 0.94;
  panel(ctx, 18, by - 58, 560, 172);
  ctx.restore();
  gauge(ctx, 96, by + 22, 52, state.speed / 80, 'SPEED KM/H', String(kmh), state.stalled);
  gauge(ctx, 216, by + 22, 52, clamp(state.alt / 2600, 0, 1), 'ALTITUDE M', String(Math.round(state.alt)), false);
  attitude(ctx, 336, by + 22, 50, state);
  gauge(ctx, 452, by + 22, 52, clamp((state.verticalSpeed + 12) / 24, 0, 1), 'CLIMB M/S', state.verticalSpeed.toFixed(1), state.verticalSpeed < -6);
  text(ctx, `AGL ${agl} m`, 96, by + 96, 13, '#cfe0d8', 'center', 600, 'Arial, sans-serif');
  text(ctx, `THR ${Math.round(state.throttle * 100)}%`, 216, by + 96, 13, '#cfe0d8', 'center', 600, 'Arial, sans-serif');
  text(ctx, state.stalled ? 'STALL!' : `${state.gForce.toFixed(1)} G`, 452, by + 96, 13, state.stalled ? '#ff6a55' : '#cfe0d8', 'center', 700);

  // bottom-right: fuel, prediction, damage
  ctx.save(); ctx.globalAlpha = 0.94;
  panel(ctx, w - 398, by - 58, 380, 172);
  ctx.restore();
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
    const y = 192 + i * 34;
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
  // destination label on a dark plate: readable against white cloud
  ctx.save();
  ctx.font = '800 11.5px Georgia, serif';
  const tw = ctx.measureText(target.name.toUpperCase()).width;
  ctx.fillStyle = 'rgba(10,14,20,0.78)';
  ctx.beginPath(); ctx.roundRect(ax - tw / 2 - 8, 101, tw + 16, 21, 6); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.5)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(ax - tw / 2 - 8, 101, tw + 16, 21, 6); ctx.stroke();
  ctx.restore();
  text(ctx, target.name.toUpperCase(), ax, 112, 11.5, GOLD, 'center', 800);
}

// Mountain relief for the chart, rendered once per chart size into
// an offscreen canvas (the country does not move), then blitted
// under the routes each frame — full terrain read at no frame cost.
const reliefCache = new Map();
function chartRelief(size) {
  const key = Math.round(size);
  if (reliefCache.has(key)) return reliefCache.get(key);
  const c = document.createElement('canvas');
  c.width = key; c.height = key;
  const g = c.getContext('2d');
  const scale = size / 17000;
  const cells = 92;
  const cell = size / cells;
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
    // invert the chart projection for this cell's centre
    const wx = 400 + ((i + 0.5) * cell - size / 2) / scale;
    const wz = (size - 14 - (j + 0.5) * cell) / scale;
    const hgt = terrainHeight(wx, wz);
    // muted hypsometric tints: valley green, forest, rock, snow —
    // dark enough that routes and labels stay the brightest things
    g.fillStyle = hgt > 1420 ? 'rgba(188,202,222,0.8)'
      : hgt > 1050 ? 'rgba(112,96,80,0.78)'
      : hgt > 700 ? 'rgba(80,88,62,0.78)'
      : hgt > 360 ? 'rgba(44,80,52,0.78)'
      : hgt > 170 ? 'rgba(56,98,56,0.78)'
      : 'rgba(84,114,66,0.78)';
    g.fillRect(i * cell, j * cell, cell + 1, cell + 1);
  }
  reliefCache.set(key, c);
  return c;
}

export function drawMinimap(ctx, view, x, y, size) {
  const { state, mission, target, from, storm, route } = view;
  panel(ctx, x, y, size, size, 12);
  const scale = size / 17000;
  const px = (wx) => x + size / 2 + (wx - 400) * scale;
  const pz = (wz) => y + size - 14 - wz * scale;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 12); ctx.clip();
  // the country first: relief, then the river winding through it
  ctx.globalAlpha = 0.55;
  ctx.drawImage(chartRelief(size), x, y, size, size);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(110,196,220,0.9)';
  ctx.lineWidth = Math.max(1.6, size * 0.008);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let wz = -1600; wz <= 16800; wz += 420) {
    const rx = px(riverCentre(wz)), rz = pz(wz);
    if (wz === -1600) ctx.moveTo(rx, rz); else ctx.lineTo(rx, rz);
  }
  ctx.stroke();
  // storm danger area west of the wall: cold wash with a hatched edge
  ctx.fillStyle = 'rgba(40,48,78,0.62)';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(clamp(px(storm.wallX), x, x + size), y);
  ctx.lineTo(clamp(px(storm.wallX), x, x + size), y + size);
  ctx.lineTo(x, y + size);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(200,205,225,0.8)'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(px(storm.wallX), y); ctx.lineTo(px(storm.wallX), y + size); ctx.stroke();
  ctx.setLineDash([]);
  // routes
  const midCanyon = { x: (from.x + target.x) / 2 + 500, z: (from.z + target.z) / 2 };
  const midRidge = { x: (from.x + target.x) / 2 + 2600, z: (from.z + target.z) / 2 };
  const drawRoute = (mid, chosen, color) => {
    // v6: unchosen routes get a dark casing under brighter, longer
    // dashes so the RIDGE alternative stays readable over relief.
    const path = () => {
      ctx.beginPath(); ctx.moveTo(px(from.x), pz(from.z));
      ctx.quadraticCurveTo(px(mid.x), pz(mid.z), px(target.x), pz(target.z));
    };
    if (!chosen) {
      ctx.strokeStyle = 'rgba(8,12,18,0.72)'; ctx.lineWidth = 4.6;
      ctx.setLineDash([9, 6]); path(); ctx.stroke();
    }
    ctx.strokeStyle = color; ctx.lineWidth = chosen ? 3.6 : 2.7;
    ctx.setLineDash(chosen ? [] : [9, 6]);
    path(); ctx.stroke();
    ctx.setLineDash([]);
  };
  drawRoute(midCanyon, route === 'canyon', route === 'canyon' ? '#ffd76a' : 'rgba(255,215,106,0.88)');
  drawRoute(midRidge, route === 'ridge', route === 'ridge' ? '#8fd0c9' : 'rgba(143,224,214,0.92)');
  // villages
  for (const v of view.villages) {
    ctx.fillStyle = v.id === target.id ? '#ffd76a' : v.id === from.id ? '#f3e6c8' : 'rgba(243,230,200,0.55)';
    ctx.beginPath(); ctx.arc(px(v.x), pz(v.z), v.id === target.id ? 5 : 3.4, 0, 7); ctx.fill();
  }
  // Labels carry a dark halo and sit clear of the route lines: the
  // destination above its dot, the departure below its dot, flipped
  // inward near the frame edge (review fix: Brinewatch / Cinder Pass).
  const halo = (str, lx, ly, color, align) => {
    ctx.save();
    ctx.font = '700 12px Arial, sans-serif';
    const tw = ctx.measureText(str).width;
    const bx = align === 'right' ? lx - tw - 5 : align === 'center' ? lx - tw / 2 - 5 : lx - 5;
    ctx.fillStyle = 'rgba(10,14,20,0.72)';
    ctx.beginPath(); ctx.roundRect(bx, ly - 9, tw + 10, 18, 5); ctx.fill();
    ctx.restore();
    text(ctx, str, lx, ly, 12, color, align, 700, 'Arial, sans-serif');
  };
  const clampLabelX = (lx, str) => {
    ctx.save(); ctx.font = '700 12px Arial, sans-serif';
    const tw = ctx.measureText(str).width; ctx.restore();
    return clamp(lx, x + tw / 2 + 8, x + size - tw / 2 - 8);
  };
  // v4: labels sit further off their dots and off the route lines —
  // destination up-left, departure down-left, route tags clear of both
  // curves (the canyon tag under its line, the ridge tag above its own)
  halo(target.name, clampLabelX(px(target.x) - 6, target.name), clamp(pz(target.z) - 19, y + 36, y + size - 14), GOLD, 'center');
  halo(from.name, clampLabelX(px(from.x) - 4, from.name), clamp(pz(from.z) + 20, y + 36, y + size - 14), INK, 'center');
  if (size > 260) {
    halo('CANYON', clampLabelX(px(midCanyon.x) - 46, 'CANYON'), pz(midCanyon.z) + 24, 'rgba(255,215,106,0.95)', 'center');
    halo('RIDGE', clampLabelX(px(midRidge.x) + 42, 'RIDGE'), pz(midRidge.z) - 24, 'rgba(143,208,201,0.95)', 'center');
    // chart legend, bottom edge, clear of both routes: what the
    // relief, river and storm wash mean, in one quiet strip
    ctx.save();
    ctx.fillStyle = 'rgba(10,14,20,0.78)';
    ctx.beginPath(); ctx.roundRect(x + 10, y + size - 34, 292, 24, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(216,178,92,0.4)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x + 10, y + size - 34, 292, 24, 6); ctx.stroke();
    ctx.fillStyle = 'rgba(206,218,234,0.95)';
    ctx.beginPath();
    ctx.moveTo(x + 20, y + size - 15); ctx.lineTo(x + 28, y + size - 27); ctx.lineTo(x + 36, y + size - 15);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(110,196,220,0.95)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 122, y + size - 18);
    ctx.quadraticCurveTo(x + 131, y + size - 26, x + 140, y + size - 18);
    ctx.stroke();
    ctx.fillStyle = 'rgba(96,110,160,0.95)';
    ctx.beginPath(); ctx.roundRect(x + 196, y + size - 27, 16, 12, 3); ctx.fill();
    ctx.restore();
    text(ctx, 'high ground', x + 42, y + size - 21, 11, 'rgba(243,230,200,0.9)', 'left', 600, 'Arial, sans-serif');
    text(ctx, 'river', x + 146, y + size - 21, 11, 'rgba(243,230,200,0.9)', 'left', 600, 'Arial, sans-serif');
    text(ctx, 'storm', x + 218, y + size - 21, 11, 'rgba(243,230,200,0.9)', 'left', 600, 'Arial, sans-serif');
  }
  // aeroplane
  ctx.save();
  ctx.translate(px(state.x), pz(state.z));
  ctx.rotate(state.heading);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = 'rgba(10,14,20,0.9)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(7, 8); ctx.lineTo(0, 3.5); ctx.lineTo(-7, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.save();
  ctx.fillStyle = 'rgba(10,14,20,0.72)';
  ctx.beginPath(); ctx.roundRect(x + 7, y + 6, 58, 19, 5); ctx.fill();
  ctx.beginPath(); ctx.roundRect(x + size - 44, y + 6, 37, 19, 5); ctx.fill();
  ctx.restore();
  text(ctx, 'STORM', x + 13, y + 16, 11, 'rgba(220,226,240,0.95)', 'left', 800, 'Arial, sans-serif');
  text(ctx, 'N ↑', x + size - 25, y + 16, 12, GOLD, 'center', 800, 'Arial, sans-serif');
}

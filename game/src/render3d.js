// render3d.js — a software 3D renderer on a 2D canvas.
// The valley is a real heightfield mesh projected through a chase or
// cockpit camera, painter-sorted far to near, with height-banded
// colour, fog, a storm wall, villages, strips and guide rings. No
// library, no assets: every pixel is drawn from the same numbers the
// flight model flies in.

import { terrainHeight, valleyCentre, villageHouses, runwayEnds, hash2 } from './world.js';
import { VILLAGES } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function skyPalette(t) {
  // t: 0 dawn .. 0.5 noon .. 1 last light / night
  const stops = [
    { t: 0.0, top: '#2c3e5a', mid: '#7d8aa5', low: '#e8b07d', sun: '#ffd9a0', fog: '#c9a98c' },
    { t: 0.35, top: '#3a6ea8', mid: '#8fb8d8', low: '#dfe9e4', sun: '#fff3d0', fog: '#c3d4dc' },
    { t: 0.62, top: '#46689a', mid: '#a8b4c4', low: '#f0c08a', sun: '#ffcf8e', fog: '#cbb49a' },
    { t: 0.85, top: '#2a3350', mid: '#6d5a72', low: '#e07a4e', sun: '#ff9a55', fog: '#9a7a74' },
    { t: 1.0, top: '#10182c', mid: '#2c3550', low: '#5a4a5e', sun: '#e8e4d8', fog: '#4a4a5e' },
  ];
  let a = stops[0], b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) if (t >= stops[i].t && t <= stops[i + 1].t) { a = stops[i]; b = stops[i + 1]; break; }
  const f = clamp((t - a.t) / Math.max(0.001, b.t - a.t), 0, 1);
  const mix = (ca, cb) => {
    const pa = [1, 3, 5].map((i) => parseInt(ca.slice(i, i + 2), 16));
    const pb = [1, 3, 5].map((i) => parseInt(cb.slice(i, i + 2), 16));
    return `rgb(${pa.map((v, i) => Math.round(lerp(v, pb[i], f))).join(',')})`;
  };
  return { top: mix(a.top, b.top), mid: mix(a.mid, b.mid), low: mix(a.low, b.low), sun: mix(a.sun, b.sun), fog: mix(a.fog, b.fog) };
}

function hexRgb(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
function fogMix(rgb, fog, f) {
  const fr = fog.startsWith('#') ? hexRgb(fog) : fog.match(/\d+/g).map(Number);
  return `rgb(${rgb.map((v, i) => Math.round(lerp(v, fr[i], f))).join(',')})`;
}

export function makeCamera(state, mode, w, h) {
  const back = mode === 'cockpit' ? 2 : 34;
  const up = mode === 'cockpit' ? 3.2 : 11;
  const fx = Math.sin(state.heading), fz = Math.cos(state.heading);
  const cam = {
    x: state.x - fx * back, z: state.z - fz * back,
    alt: state.alt + up + (mode === 'chase' ? -state.pitch * 14 : 0),
    heading: state.heading, pitch: state.pitch * 0.72 - 0.045, roll: state.roll * 0.82,
    w, h, focal: h * 1.02,
  };
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  cam.f = [fx * cp, sp, fz * cp];                    // forward (x, alt, z)
  cam.r0 = [Math.cos(state.heading), 0, -Math.sin(state.heading)];
  cam.u0 = [cam.f[1] * cam.r0[2] - cam.f[2] * cam.r0[1], cam.f[2] * cam.r0[0] - cam.f[0] * cam.r0[2], cam.f[0] * cam.r0[1] - cam.f[1] * cam.r0[0]];
  const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
  cam.r = cam.r0.map((v, i) => v * cr + cam.u0[i] * sr);
  cam.u = cam.u0.map((v, i) => v * cr - cam.r0[i] * sr);
  cam.project = (x, alt, z) => {
    const dx = x - cam.x, dy = alt - cam.alt, dz = z - cam.z;
    const depth = dx * cam.f[0] + dy * cam.f[1] + dz * cam.f[2];
    if (depth < 4) return null;
    const rx = dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2];
    const uy = dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2];
    return { x: w / 2 + (rx / depth) * cam.focal, y: h / 2 - (uy / depth) * cam.focal, depth, scale: cam.focal / depth };
  };
  return cam;
}

function terrainColor(height, x, z, shade) {
  let c;
  if (height < 95 && Math.abs(x - valleyCentre(z)) < 260) c = [74, 116, 128];       // river
  else if (height < 150) c = [104, 138, 84];                                        // valley pasture
  else if (height < 520) c = [70, 104, 66];                                         // pine forest
  else if (height < 880) c = [96, 96, 78];                                          // scrub & scree
  else if (height < 1250) c = [118, 110, 104];                                      // bare rock
  else c = [232, 236, 240];                                                         // snow
  const s = clamp(shade, 0.55, 1.25);
  return c.map((v) => clamp(Math.round(v * s), 0, 255));
}

export function drawScene(ctx, view) {
  const { w, h, state, mission, mode, storm, rings, target, beacon } = view;
  const pal = skyPalette(mission.timeOfDay);
  const cam = makeCamera(state, mode, w, h);

  // --- sky, sun, far ranges silhouette
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, pal.top); sky.addColorStop(0.55, pal.mid); sky.addColorStop(0.78, pal.low);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  const sunDir = 2.25 - mission.timeOfDay * 1.5;
  const sunP = cam.project(state.x + Math.sin(sunDir) * 9000, state.alt + 1500 - mission.timeOfDay * 1900, state.z + Math.cos(sunDir) * 9000);
  if (sunP) {
    const g = ctx.createRadialGradient(sunP.x, sunP.y, 4, sunP.x, sunP.y, 190);
    g.addColorStop(0, pal.sun); g.addColorStop(0.18, pal.sun + ''); g.addColorStop(1, 'rgba(255,200,140,0)');
    ctx.globalAlpha = 0.85; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sunP.x, sunP.y, 190, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = pal.sun; ctx.beginPath(); ctx.arc(sunP.x, sunP.y, 26, 0, 7); ctx.fill();
  }

  // --- terrain mesh around the aeroplane, snapped so it does not swim
  const step = 190, radius = 5600;
  const gx0 = Math.floor((state.x - radius) / step), gx1 = Math.ceil((state.x + radius) / step);
  const gz0 = Math.floor((state.z - radius) / step), gz1 = Math.ceil((state.z + radius) / step);
  const heights = new Map();
  const H = (gx, gz) => {
    const k = gx + ',' + gz;
    if (!heights.has(k)) heights.set(k, terrainHeight(gx * step, gz * step));
    return heights.get(k);
  };
  const quads = [];
  for (let gx = gx0; gx < gx1; gx++) for (let gz = gz0; gz < gz1; gz++) {
    const x = gx * step, z = gz * step;
    const cx = x + step / 2, cz = z + step / 2;
    const dx = cx - cam.x, dz = cz - cam.z;
    const depth = dx * cam.f[0] + dz * cam.f[2];
    if (depth < -200 || Math.hypot(dx, dz) > radius + step) continue;
    quads.push({ gx, gz, depth });
  }
  quads.sort((a, b) => b.depth - a.depth);
  const fogFar = 2600 + storm.visibility * 4200;
  for (const q of quads) {
    const x = q.gx * step, z = q.gz * step;
    const pts = [
      cam.project(x, H(q.gx, q.gz), z), cam.project(x + step, H(q.gx + 1, q.gz), z),
      cam.project(x + step, H(q.gx + 1, q.gz + 1), z + step), cam.project(x, H(q.gx, q.gz + 1), z + step),
    ];
    if (pts.some((p) => !p)) continue;
    const hMid = (H(q.gx, q.gz) + H(q.gx + 1, q.gz + 1)) / 2;
    const shade = 0.82 + clamp((H(q.gx, q.gz) - H(q.gx + 1, q.gz + 1)) / 260, -0.35, 0.4);
    const fogF = clamp((q.depth - 700) / fogFar, 0, 0.92);
    ctx.fillStyle = fogMix(terrainColor(hMid, x + step / 2, z + step / 2, shade), pal.fog, fogF);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath(); ctx.fill();
  }

  // --- storm wall: a dark curtain eating the western sky
  if (storm.exposure > 0.03 || mission.storm > 0.25) {
    ctx.save();
    for (let i = 0; i < 9; i++) {
      const zz = state.z - 5200 + i * 1300;
      const base = cam.project(storm.wallX, terrainHeight(storm.wallX, zz), zz);
      const top = cam.project(storm.wallX, 2600 + hash2(i, 3) * 700, zz);
      if (!base || !top) continue;
      const wid = 900 * base.scale;
      const grad = ctx.createLinearGradient(0, top.y, 0, base.y);
      grad.addColorStop(0, 'rgba(38,42,58,0.45)'); grad.addColorStop(1, 'rgba(52,54,66,0.22)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse((base.x + top.x) / 2, (base.y + top.y) / 2, clamp(wid, 24, 175), clamp((base.y - top.y) / 2, 30, 300), 0, 0, 7);
      ctx.fill();
    }
    ctx.restore();
  }

  // --- clouds drifting over the valley
  ctx.save();
  for (let i = 0; i < 26; i++) {
    const cx = (hash2(i, 21) - 0.5) * 11000 + state.x * 0.92;
    const cz = state.z + hash2(i, 22) * 9000 - 1500;
    const p = cam.project(cx, 2150 + hash2(i, 23) * 550, cz);
    if (!p || p.x < -300 || p.x > w + 300) continue;
    const s = clamp(150 * p.scale, 8, 210);
    ctx.fillStyle = mission.timeOfDay > 0.8 ? 'rgba(70,64,84,0.75)' : 'rgba(248,246,240,0.82)';
    for (let j = 0; j < 4; j++) {
      ctx.beginPath();
      ctx.ellipse(p.x + (j - 1.5) * s * 0.55, p.y + Math.sin(j * 2.1) * s * 0.12, s * (0.75 - j * 0.1), s * 0.3, 0, 0, 7);
      ctx.fill();
    }
  }
  ctx.restore();

  // --- villages, strips, houses, lights
  for (const v of VILLAGES) {
    const dist = Math.hypot(v.x - state.x, v.z - state.z);
    if (dist > 7200) continue;
    drawVillage(ctx, cam, v, pal, view.time, v.id === target.id);
  }

  // --- guide rings
  for (const ring of rings) {
    if (ring.done) continue;
    ctx.save();
    ctx.strokeStyle = ring.next ? '#ffd76a' : 'rgba(255,215,106,0.45)';
    ctx.lineWidth = ring.next ? 5 : 3;
    ctx.shadowColor = '#ffb347'; ctx.shadowBlur = ring.next ? 16 : 4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= 36; i++) {
      const a = i / 36 * Math.PI * 2;
      const rx = Math.cos(ring.heading) * Math.cos(a) * ring.r;
      const rz = -Math.sin(ring.heading) * Math.cos(a) * ring.r;
      const p = cam.project(ring.x + rx, ring.alt + Math.sin(a) * ring.r, ring.z + rz);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // --- search beacon smoke / flare
  if (beacon && !beacon.found) {
    const p = cam.project(beacon.x, terrainHeight(beacon.x, beacon.z) + 30, beacon.z);
    if (p && beacon.revealed) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,120,60,0.9)';
      ctx.beginPath(); ctx.arc(p.x, p.y - 20 * p.scale, Math.max(3, 7 * p.scale), 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(90,90,96,0.55)';
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.ellipse(p.x + i * 4 * p.scale, p.y - (30 + i * 26) * p.scale, (10 + i * 7) * p.scale, (7 + i * 4) * p.scale, 0, 0, 7);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // --- precipitation streaks when the storm is on you
  if (storm.exposure > 0.58) {
    ctx.save();
    ctx.strokeStyle = 'rgba(220,228,238,0.5)'; ctx.lineWidth = 1.4;
    const n = Math.floor(storm.exposure * 90);
    for (let i = 0; i < n; i++) {
      const x = hash2(i, Math.floor(view.time * 9)) * w;
      const y = hash2(i * 7, Math.floor(view.time * 9) + 40) * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 9, y + 26); ctx.stroke();
    }
    ctx.restore();
  }

  if (mode === 'chase') drawAircraft(ctx, w, h, state, view.time);
  else drawCockpitFrame(ctx, w, h, state, view.time);
  return cam;
}

function drawVillage(ctx, cam, v, pal, time, isTarget) {
  const ends = runwayEnds(v);
  const shelf = terrainHeight(v.x, v.z);
  const perp = [Math.cos(v.runway), -Math.sin(v.runway)];
  const hw = ends.width / 2;
  const corners = [
    [ends.ax + perp[0] * hw, ends.az + perp[1] * hw], [ends.ax - perp[0] * hw, ends.az - perp[1] * hw],
    [ends.bx - perp[0] * hw, ends.bz - perp[1] * hw], [ends.bx + perp[0] * hw, ends.bz + perp[1] * hw],
  ].map(([x, z]) => cam.project(x, shelf + 1, z));
  if (corners.every(Boolean)) {
    ctx.fillStyle = '#4c4a48';
    ctx.beginPath(); ctx.moveTo(corners[0].x, corners[0].y);
    corners.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath(); ctx.fill();
    // centreline dashes + threshold bars
    ctx.strokeStyle = 'rgba(245,240,225,0.9)';
    for (let i = 0; i < 9; i++) {
      const t0 = 0.06 + i * 0.105, t1 = t0 + 0.05;
      const a = cam.project(lerp(ends.ax, ends.bx, t0), shelf + 2, lerp(ends.az, ends.bz, t0));
      const b = cam.project(lerp(ends.ax, ends.bx, t1), shelf + 2, lerp(ends.az, ends.bz, t1));
      if (a && b) { ctx.lineWidth = Math.max(1, 3.2 * a.scale); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    // edge lights, brighter at the destination
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      for (const s of [1, -1]) {
        const p = cam.project(lerp(ends.ax, ends.bx, t) + perp[0] * hw * s, shelf + 3, lerp(ends.az, ends.bz, t) + perp[1] * hw * s);
        if (!p) continue;
        ctx.fillStyle = isTarget ? '#ffd76a' : 'rgba(255,220,150,0.75)';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(2.6 * p.scale, 1, 5), 0, 7); ctx.fill();
      }
    }
  }
  // houses with lit windows and chimney smoke
  for (const house of villageHouses(v)) {
    const gy = terrainHeight(house.x, house.z);
    const p = cam.project(house.x, gy, house.z);
    if (!p || p.depth > 5200) continue;
    const s = p.scale;
    const bw = house.w * s, bh = house.h * s;
    if (bw < 1.5) continue;
    ctx.fillStyle = v.hue;
    ctx.fillRect(p.x - bw / 2, p.y - bh, bw, bh);
    ctx.fillStyle = '#5d4038';
    ctx.beginPath();
    ctx.moveTo(p.x - bw * 0.62, p.y - bh); ctx.lineTo(p.x, p.y - bh - bw * 0.34); ctx.lineTo(p.x + bw * 0.62, p.y - bh);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,205,110,0.95)';
    ctx.fillRect(p.x - bw * 0.28, p.y - bh * 0.62, Math.max(1, bw * 0.16), Math.max(1, bh * 0.22));
    ctx.fillRect(p.x + bw * 0.14, p.y - bh * 0.62, Math.max(1, bw * 0.16), Math.max(1, bh * 0.22));
  }
  // destination beacon beam
  if (isTarget) {
    const p = cam.project(v.x, shelf, v.z);
    const top = cam.project(v.x, shelf + 520, v.z);
    if (p && top) {
      const grad = ctx.createLinearGradient(0, top.y, 0, p.y);
      grad.addColorStop(0, 'rgba(255,215,106,0)');
      grad.addColorStop(1, `rgba(255,215,106,${0.32 + Math.sin(time * 2.4) * 0.1})`);
      ctx.fillStyle = grad;
      const wid = clamp(26 * p.scale, 3, 42);
      ctx.fillRect(p.x - wid / 2, top.y, wid, p.y - top.y);
    }
  }
}

// The aeroplane herself: a high-wing mountain courier in cream and
// rescue red, drawn from behind with bank, pitch and prop blur.
export function drawAircraft(ctx, w, h, state, time) {
  const cx = w / 2, cy = h * 0.58 - state.pitch * 80;
  const s = 1.02;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.roll * 0.92);
  ctx.scale(s, s);
  // tailplane + fin
  ctx.fillStyle = '#a83a32';
  ctx.beginPath(); ctx.moveTo(-58, 26); ctx.lineTo(58, 26); ctx.lineTo(44, 38); ctx.lineTo(-44, 38); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-7, 30); ctx.lineTo(0, -34); ctx.lineTo(9, 30); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f3e6c8'; ctx.fillRect(-2.5, -30, 5, 34);
  // main wing
  const wingGrad = ctx.createLinearGradient(-190, 0, 190, 0);
  wingGrad.addColorStop(0, '#8c2f2a'); wingGrad.addColorStop(0.5, '#c2483e'); wingGrad.addColorStop(1, '#8c2f2a');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-196, -6); ctx.lineTo(-40, -20); ctx.lineTo(40, -20); ctx.lineTo(196, -6);
  ctx.lineTo(188, 8); ctx.lineTo(38, -2); ctx.lineTo(-38, -2); ctx.lineTo(-188, 8);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f3e6c8';
  ctx.fillRect(-196, -7, 30, 13); ctx.fillRect(166, -7, 30, 13);
  // struts
  ctx.strokeStyle = 'rgba(60,44,40,0.85)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-26, 26); ctx.lineTo(-104, 2); ctx.moveTo(26, 26); ctx.lineTo(104, 2); ctx.stroke();
  // fuselage
  const fus = ctx.createLinearGradient(0, -46, 0, 44);
  fus.addColorStop(0, '#f7ecd2'); fus.addColorStop(0.55, '#e8d5ae'); fus.addColorStop(1, '#b98d5f');
  ctx.fillStyle = fus;
  ctx.beginPath();
  ctx.moveTo(0, -52);
  ctx.bezierCurveTo(24, -44, 30, -12, 27, 18);
  ctx.bezierCurveTo(24, 40, 12, 48, 0, 48);
  ctx.bezierCurveTo(-12, 48, -24, 40, -27, 18);
  ctx.bezierCurveTo(-30, -12, -24, -44, 0, -52);
  ctx.fill();
  ctx.fillStyle = '#a83a32'; ctx.fillRect(-27, 8, 54, 9);
  // cabin glass
  ctx.fillStyle = '#22384a';
  ctx.beginPath(); ctx.ellipse(0, -30, 17, 15, 0, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(180,220,240,0.55)';
  ctx.beginPath(); ctx.ellipse(-6, -35, 7, 6, -0.5, 0, 7); ctx.fill();
  // gear legs + skis
  ctx.strokeStyle = '#4a3a34'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(-16, 34); ctx.lineTo(-34, 58); ctx.moveTo(16, 34); ctx.lineTo(34, 58); ctx.stroke();
  ctx.fillStyle = '#6d4c3a';
  ctx.fillRect(-52, 56, 38, 6); ctx.fillRect(14, 56, 38, 6);
  // nav lights
  const blink = Math.sin(time * 6) > 0.4;
  ctx.fillStyle = '#ff4a3d'; ctx.beginPath(); ctx.arc(-194, 0, 4, 0, 7); ctx.fill();
  ctx.fillStyle = '#3dff7a'; ctx.beginPath(); ctx.arc(194, 0, 4, 0, 7); ctx.fill();
  if (blink) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -36, 4.5, 0, 7); ctx.fill(); }
  ctx.restore();
}

export function drawCockpitFrame(ctx, w, h, state, time) {
  // Windshield posts, glareshield and a blurred propeller arc; the
  // instruments themselves are drawn by instruments.js on the panel.
  ctx.save();
  ctx.translate(w / 2, h * 0.46);
  ctx.rotate(state.roll * 0.12);
  ctx.translate(-w / 2, -h * 0.46);
  if (state.throttle > 0.04) {
    ctx.strokeStyle = 'rgba(40,36,34,0.28)';
    ctx.lineWidth = 26;
    ctx.beginPath(); ctx.arc(w / 2, h * 0.52, 215, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
    ctx.strokeStyle = 'rgba(40,36,34,0.16)';
    ctx.beginPath(); ctx.arc(w / 2, h * 0.52, 215, Math.PI * 0.12, Math.PI * 0.88); ctx.stroke();
  }
  ctx.fillStyle = '#23282f';
  ctx.beginPath();
  ctx.moveTo(0, h); ctx.lineTo(0, h * 0.62); ctx.lineTo(w * 0.16, h * 0.72);
  ctx.lineTo(w * 0.84, h * 0.72); ctx.lineTo(w, h * 0.62); ctx.lineTo(w, h);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2e353f';
  ctx.fillRect(w * 0.13, h * 0.7, w * 0.74, 10);
  ctx.strokeStyle = '#1b1f26'; ctx.lineWidth = 26;
  ctx.beginPath(); ctx.moveTo(w * 0.06, h * 0.72); ctx.lineTo(w * 0.2, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(w * 0.94, h * 0.72); ctx.lineTo(w * 0.8, 0); ctx.stroke();
  ctx.lineWidth = 14;
  ctx.beginPath(); ctx.moveTo(w / 2, h * 0.7); ctx.lineTo(w / 2, 0); ctx.stroke();
  ctx.restore();
}

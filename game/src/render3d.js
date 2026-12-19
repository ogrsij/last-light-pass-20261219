// render3d.js — LAST LIGHT's valley renderer (v2).
// A software 3D renderer on a 2D canvas, rebuilt after review:
// two terrain LOD rings with sun-lit normals, slope/height/noise
// colour, a glinting river ribbon, thousands of pines and rocks,
// 3D village houses, layered clouds and a storm curtain, a detailed
// high-wing courier, and a riveted cockpit with yoke and throttle.
// No library, no assets: every pixel is drawn from the same numbers
// the flight model flies in, so the world you see is the world you hit.

import { terrainHeight, valleyCentre, villageHouses, runwayEnds, hash2, pineAt } from './world.js';
import { VILLAGES } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function skyPalette(t) {
  const stops = [
    { t: 0.0, top: '#26365a', mid: '#7d8aa5', low: '#e8a56d', sun: '#ffd9a0', fog: '#c9a98c' },
    { t: 0.35, top: '#2f66a3', mid: '#8fb8d8', low: '#e6efe2', sun: '#fff3d0', fog: '#c3d4dc' },
    { t: 0.62, top: '#3d5f96', mid: '#a3aec2', low: '#f0b978', sun: '#ffcf8e', fog: '#cbb49a' },
    { t: 0.85, top: '#232c4c', mid: '#6d5570', low: '#e8734a', sun: '#ff9a55', fog: '#9a7a74' },
    { t: 1.0, top: '#0c1428', mid: '#28324e', low: '#5a4a5e', sun: '#e8e4d8', fog: '#45455c' },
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

// Smoothed chase camera: the airframe may jitter in turbulence, the
// camera must not. Heading/pitch/roll ease toward the aeroplane.
let camSmooth = null;
export function makeCamera(state, mode, w, h) {
  if (!camSmooth || mode === 'cockpit') {
    camSmooth = { heading: state.heading, pitch: state.pitch, roll: state.roll, alt: state.alt };
  } else {
    const dh = Math.atan2(Math.sin(state.heading - camSmooth.heading), Math.cos(state.heading - camSmooth.heading));
    camSmooth.heading += dh * 0.08;
    camSmooth.pitch += (state.pitch - camSmooth.pitch) * 0.09;
    camSmooth.roll += (state.roll - camSmooth.roll) * 0.1;
    camSmooth.alt += (state.alt - camSmooth.alt) * 0.12;
  }
  const heading = mode === 'cockpit' ? state.heading : camSmooth.heading;
  const pitchS = mode === 'cockpit' ? state.pitch : camSmooth.pitch;
  const rollS = mode === 'cockpit' ? state.roll : camSmooth.roll;
  const back = mode === 'cockpit' ? 2 : 36;
  const up = mode === 'cockpit' ? 3.4 : 12.5;
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const cam = {
    x: state.x - fx * back, z: state.z - fz * back,
    alt: (mode === 'cockpit' ? state.alt : camSmooth.alt) + up + (mode === 'chase' ? -pitchS * 15 : 0),
    heading, pitch: pitchS * 0.7 - 0.05, roll: rollS * 0.8,
    w, h, focal: h * 1.04,
  };
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  cam.f = [fx * cp, sp, fz * cp];
  cam.r0 = [Math.cos(heading), 0, -Math.sin(heading)];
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

// Terrain colour from height, slope and a fine noise grain, lit by a
// fixed sun. Steep faces become rock at any height; snow only settles
// where the slope allows; forest darkens with grain so slopes read as
// wooded, not painted.
function terrainColor(height, slope, x, z, sunDot, timeOfDay) {
  const grain = hash2(Math.floor(x / 47), Math.floor(z / 47)) * 0.16
    + hash2(Math.floor(x / 13), Math.floor(z / 13)) * 0.07;
  let c;
  const snowLine = 1180 + hash2(Math.floor(x / 300), Math.floor(z / 300)) * 260;
  if (height > snowLine && slope < 1.05) c = [238, 242, 248];
  else if (slope > 1.15) c = [108, 100, 96];
  else if (height > 1050) c = slope > 0.6 ? [126, 116, 106] : [96, 108, 82];
  else if (height > 640) c = slope > 0.7 ? [104, 100, 84] : [64, 98, 62];
  else if (height > 300) c = [54, 90, 56];
  else if (height > 150) c = [76, 112, 66];
  else c = [102, 136, 80];
  if (height < 130 && Math.abs(x - valleyCentre(z)) < 300) c = [128, 138, 96]; // river banks
  const warm = timeOfDay > 0.6 ? 1.06 : 1.0;
  const s = clamp(0.52 + sunDot * 0.78, 0.42, 1.28) * (0.9 + grain);
  return [clamp(c[0] * s * warm, 0, 255), clamp(c[1] * s, 0, 255), clamp(c[2] * s * (2 - warm), 0, 255)]
    .map(Math.round);
}

export function drawScene(ctx, view) {
  const { w, h, state, mission, mode, storm, rings, target, beacon } = view;
  const pal = skyPalette(mission.timeOfDay);
  const cam = makeCamera(state, mode, w, h);
  const sunDir = 2.25 - mission.timeOfDay * 1.5;
  const sunVec = [Math.sin(sunDir) * 0.72, 0.62 - mission.timeOfDay * 0.34, Math.cos(sunDir) * 0.72];

  // --- sky, sun glow, high cirrus bands
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, pal.top); sky.addColorStop(0.52, pal.mid); sky.addColorStop(0.76, pal.low);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  const sunP = cam.project(state.x + Math.sin(sunDir) * 9000, state.alt + 1500 - mission.timeOfDay * 1900, state.z + Math.cos(sunDir) * 9000);
  if (sunP) {
    const g = ctx.createRadialGradient(sunP.x, sunP.y, 4, sunP.x, sunP.y, 260);
    g.addColorStop(0, pal.sun); g.addColorStop(0.16, 'rgba(255,205,150,0.55)'); g.addColorStop(1, 'rgba(255,200,140,0)');
    ctx.globalAlpha = 0.9; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sunP.x, sunP.y, 260, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = pal.sun; ctx.beginPath(); ctx.arc(sunP.x, sunP.y, 24, 0, 7); ctx.fill();
  }
  ctx.save();
  for (let i = 0; i < 7; i++) {
    const cz = state.z + 2600 + i * 1400;
    const p = cam.project(state.x + (hash2(i, 31) - 0.5) * 9000, 2900 + hash2(i, 32) * 500, cz);
    if (!p) continue;
    ctx.fillStyle = mission.timeOfDay > 0.75 ? 'rgba(240,170,140,0.35)' : 'rgba(255,252,246,0.4)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 320 * p.scale + 60, 13 * p.scale + 4, 0, 0, 7); ctx.fill();
  }
  ctx.restore();

  // --- terrain: fine mesh near, coarse ring to the horizon
  const fogFar = 2400 + storm.visibility * 4600;
  drawTerrainRing(ctx, cam, state, 96, 4300, 0, pal, sunVec, fogFar, mission.timeOfDay);
  drawTerrainRing(ctx, cam, state, 384, 10500, 4100, pal, sunVec, fogFar * 1.5, mission.timeOfDay, true);

  // --- river ribbon down the valley floor, glinting
  drawRiver(ctx, cam, state, view.time, pal);

  // --- pines and rocks, painter-sorted with the villages
  drawScatter(ctx, cam, state, pal, mission.timeOfDay);

  // --- storm wall: layered curtain with rain shafts and lightning
  if (storm.exposure > 0.03 || mission.storm > 0.25) drawStormWall(ctx, cam, state, storm, view.time);

  // --- clouds: shaded puffs above, a sea of cloud in the low valley
  drawClouds(ctx, cam, state, mission, view.time);

  // --- villages, strips, houses, lights
  for (const v of VILLAGES) {
    const dist = Math.hypot(v.x - state.x, v.z - state.z);
    if (dist > 7800) continue;
    drawVillage(ctx, cam, v, pal, view.time, v.id === target.id, (view.supplied || {})[v.id] || 0);
  }

  // --- guide rings with chevrons showing the way through
  for (const ring of rings) {
    if (ring.done) continue;
    ctx.save();
    ctx.strokeStyle = ring.next ? '#ffd76a' : 'rgba(255,215,106,0.42)';
    ctx.lineWidth = ring.next ? 5.5 : 3;
    ctx.shadowColor = '#ffb347'; ctx.shadowBlur = ring.next ? 18 : 4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= 40; i++) {
      const a = i / 40 * Math.PI * 2;
      const rx = Math.cos(ring.heading) * Math.cos(a) * ring.r;
      const rz = -Math.sin(ring.heading) * Math.cos(a) * ring.r;
      const p = cam.project(ring.x + rx, ring.alt + Math.sin(a) * ring.r, ring.z + rz);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    if (ring.next) {
      const c = cam.project(ring.x, ring.alt, ring.z);
      if (c) {
        ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(255,215,106,0.95)';
        const s = clamp(16 * c.scale, 5, 22);
        ctx.beginPath();
        ctx.moveTo(c.x - s, c.y - s * 0.7); ctx.lineTo(c.x + s * 0.4, c.y); ctx.lineTo(c.x - s, c.y + s * 0.7);
        ctx.lineTo(c.x - s * 0.45, c.y); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }

  // --- search beacon smoke / flare
  if (beacon && !beacon.found && beacon.revealed) {
    const p = cam.project(beacon.x, terrainHeight(beacon.x, beacon.z) + 30, beacon.z);
    if (p) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,120,60,0.95)';
      ctx.beginPath(); ctx.arc(p.x, p.y - 20 * p.scale, Math.max(3, 7 * p.scale), 0, 7); ctx.fill();
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = `rgba(96,96,104,${0.55 - i * 0.06})`;
        ctx.beginPath();
        ctx.ellipse(p.x + i * 5 * p.scale, p.y - (30 + i * 27) * p.scale, (10 + i * 7) * p.scale, (7 + i * 4) * p.scale, 0, 0, 7);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // --- precipitation streaks when the storm is on you
  if (storm.exposure > 0.55) {
    ctx.save();
    ctx.strokeStyle = 'rgba(220,228,238,0.5)'; ctx.lineWidth = 1.4;
    const n = Math.floor(storm.exposure * 110);
    const tick = Math.floor(view.time * 9);
    for (let i = 0; i < n; i++) {
      const x = hash2(i, tick) * w;
      const y = hash2(i * 7, tick + 40) * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 10, y + 28); ctx.stroke();
    }
    ctx.restore();
  }

  // --- vignette for the last-light mood
  const vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.42, w / 2, h / 2, h * 0.95);
  vg.addColorStop(0, 'rgba(10,10,18,0)'); vg.addColorStop(1, 'rgba(10,10,18,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);

  if (mode === 'chase') drawAircraft(ctx, w, h, state, view.time);
  else drawCockpitFrame(ctx, w, h, state, view.time);
  return cam;
}

function drawTerrainRing(ctx, cam, state, step, radius, innerSkip, pal, sunVec, fogFar, timeOfDay, farRing = false) {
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
    const cx = gx * step + step / 2, cz = gz * step + step / 2;
    const dx = cx - cam.x, dz = cz - cam.z;
    const dist = Math.hypot(dx, dz);
    if (dist > radius + step || dist < innerSkip) continue;
    const depth = dx * cam.f[0] + dz * cam.f[2];
    if (depth < -step) continue;
    quads.push({ gx, gz, depth });
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    const x = q.gx * step, z = q.gz * step;
    const h00 = H(q.gx, q.gz), h10 = H(q.gx + 1, q.gz), h11 = H(q.gx + 1, q.gz + 1), h01 = H(q.gx, q.gz + 1);
    const pts = [
      cam.project(x, h00, z), cam.project(x + step, h10, z),
      cam.project(x + step, h11, z + step), cam.project(x, h01, z + step),
    ];
    if (pts.some((p) => !p)) continue;
    if (pts.every((p) => p.x < -80 || p.x > cam.w + 80) || pts.every((p) => p.y < -80 || p.y > cam.h + 80)) continue;
    // surface normal from the height gradient, dotted with the sun
    const dHx = ((h10 + h11) - (h00 + h01)) / (2 * step);
    const dHz = ((h01 + h11) - (h00 + h10)) / (2 * step);
    const inv = 1 / Math.hypot(dHx, 1, dHz);
    const sunDot = (-dHx * sunVec[0] + sunVec[1] - dHz * sunVec[2]) * inv;
    const slope = Math.hypot(dHx, dHz);
    const hMid = (h00 + h10 + h11 + h01) / 4;
    const fogF = clamp((q.depth - 650) / fogFar, 0, farRing ? 0.96 : 0.92);
    ctx.fillStyle = fogMix(terrainColor(hMid, slope, x + step / 2, z + step / 2, sunDot, timeOfDay), pal.fog, fogF);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath(); ctx.fill();
    // forest speckle on near wooded quads: dark flecks that read as canopy
    if (!farRing && q.depth < 2400 && hMid > 170 && hMid < 900 && slope < 0.8) {
      const n = 5;
      ctx.fillStyle = 'rgba(24,44,30,0.5)';
      for (let i = 0; i < n; i++) {
        const fx = x + hash2(q.gx * 7 + i, q.gz * 3) * step;
        const fz = z + hash2(q.gx * 3, q.gz * 7 + i) * step;
        const p = cam.project(fx, terrainHeight(fx, fz) + 7, fz);
        if (!p) continue;
        const s = clamp(9 * p.scale, 0.8, 7);
        ctx.beginPath(); ctx.ellipse(p.x, p.y, s, s * 0.62, 0, 0, 7); ctx.fill();
      }
    }
  }
}

function drawRiver(ctx, cam, state, time, pal) {
  ctx.save();
  const segs = [];
  for (let dz = -2600; dz < 6800; dz += 230) {
    const z = Math.floor((state.z + dz) / 230) * 230;
    segs.push(z);
  }
  segs.sort((a, b) => Math.abs(b - state.z) - Math.abs(a - state.z));
  for (const z of segs) {
    const cx0 = valleyCentre(z), cx1 = valleyCentre(z + 230);
    const y0 = terrainHeight(cx0, z) + 3, y1 = terrainHeight(cx1, z + 230) + 3;
    if (y0 > 260 || y1 > 260) continue;
    const wid = 58;
    const pts = [
      cam.project(cx0 - wid, y0, z), cam.project(cx0 + wid, y0, z),
      cam.project(cx1 + wid, y1, z + 230), cam.project(cx1 - wid, y1, z + 230),
    ];
    if (pts.some((p) => !p)) continue;
    const glint = 0.5 + 0.5 * Math.sin(time * 1.7 + z * 0.02);
    ctx.fillStyle = `rgba(${86 + glint * 70},${138 + glint * 60},${158 + glint * 55},0.92)`;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawScatter(ctx, cam, state, pal, timeOfDay) {
  const items = [];
  const R = 2700, cell = 90;
  const gx0 = Math.floor((state.x - R) / cell), gx1 = Math.ceil((state.x + R) / cell);
  const gz0 = Math.floor((state.z - R) / cell), gz1 = Math.ceil((state.z + R) / cell);
  for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
    const tree = pineAt(gx, gz);
    if (!tree) continue;
    const dx = tree.x - cam.x, dz = tree.z - cam.z;
    const depth = dx * cam.f[0] + dz * cam.f[2];
    if (depth < 30 || depth > R + 400) continue;
    items.push({ ...tree, depth });
  }
  items.sort((a, b) => b.depth - a.depth);
  const dusk = timeOfDay > 0.72;
  for (const t of items) {
    const base = cam.project(t.x, t.h, t.z);
    if (!base || base.x < -40 || base.x > cam.w + 40) continue;
    const s = base.scale;
    const treeH = t.s * 2.6 * s;
    if (treeH < 2.2) continue;
    const fogF = clamp((t.depth - 800) / 3200, 0, 0.85);
    // shadow blob
    ctx.fillStyle = 'rgba(20,30,24,0.35)';
    ctx.beginPath(); ctx.ellipse(base.x + treeH * 0.16, base.y, treeH * 0.34, treeH * 0.09, 0, 0, 7); ctx.fill();
    // trunk + three canopy tiers, lit side warmer
    ctx.fillStyle = fogMix([74, 54, 40], pal.fog, fogF);
    ctx.fillRect(base.x - Math.max(0.7, 1.1 * s), base.y - treeH * 0.22, Math.max(1.4, 2.2 * s), treeH * 0.22);
    for (let tier = 0; tier < 3; tier++) {
      const ty = base.y - treeH * (0.16 + tier * 0.27);
      const tw = treeH * (0.42 - tier * 0.1);
      const th = treeH * 0.42;
      ctx.fillStyle = fogMix(dusk ? [30, 52, 42] : [34, 72, 46], pal.fog, fogF);
      ctx.beginPath();
      ctx.moveTo(base.x - tw, ty); ctx.lineTo(base.x, ty - th); ctx.lineTo(base.x + tw, ty);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = fogMix(dusk ? [52, 74, 56] : [66, 116, 66], pal.fog, fogF);
      ctx.beginPath();
      ctx.moveTo(base.x, ty - th); ctx.lineTo(base.x + tw, ty); ctx.lineTo(base.x + tw * 0.18, ty);
      ctx.closePath(); ctx.fill();
    }
  }
}

function drawStormWall(ctx, cam, state, storm, time) {
  ctx.save();
  for (let i = 0; i < 11; i++) {
    const zz = state.z - 6200 + i * 1250;
    const base = cam.project(storm.wallX, terrainHeight(storm.wallX, zz), zz);
    const top = cam.project(storm.wallX, 2750 + hash2(i, 3) * 800, zz);
    if (!base || !top) continue;
    const wid = clamp(1050 * base.scale, 30, 210);
    const grad = ctx.createLinearGradient(0, top.y, 0, base.y);
    grad.addColorStop(0, 'rgba(30,34,52,0.62)');
    grad.addColorStop(0.55, 'rgba(44,48,66,0.5)');
    grad.addColorStop(1, 'rgba(60,62,78,0.3)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse((base.x + top.x) / 2, (base.y + top.y) / 2, wid, clamp((base.y - top.y) / 2, 36, 340), 0, 0, 7);
    ctx.fill();
    // rain shaft under the cell
    ctx.fillStyle = 'rgba(150,164,188,0.16)';
    ctx.fillRect(base.x - wid * 0.55, (base.y + top.y) / 2, wid * 1.1, (base.y - top.y) / 2);
  }
  // occasional lightning inside the wall
  const flash = hash2(Math.floor(time * 0.7), 99);
  if (flash > 0.93) {
    const p = cam.project(storm.wallX, 1900, state.z + (flash - 0.93) * 30000 - 1200);
    if (p) {
      const g = ctx.createRadialGradient(p.x, p.y, 6, p.x, p.y, 240);
      g.addColorStop(0, 'rgba(230,238,255,0.85)'); g.addColorStop(1, 'rgba(230,238,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, 240, 0, 7); ctx.fill();
    }
  }
  ctx.restore();
}

function drawClouds(ctx, cam, state, mission, time) {
  ctx.save();
  const dusk = mission.timeOfDay > 0.72;
  for (let i = 0; i < 30; i++) {
    const cx = (hash2(i, 21) - 0.5) * 12000 + state.x * 0.92 + Math.sin(time * 0.01 + i) * 60;
    const cz = state.z + hash2(i, 22) * 9800 - 1800;
    const alt = 2050 + hash2(i, 23) * 650;
    const p = cam.project(cx, alt, cz);
    if (!p || p.x < -340 || p.x > cam.w + 340) continue;
    const s = clamp(135 * p.scale, 8, 175);
    for (let j = 0; j < 5; j++) {
      const ox = (j - 2) * s * 0.52, oy = Math.sin(j * 2.1 + i) * s * 0.1;
      const rx = s * (0.82 - Math.abs(j - 2) * 0.13), ry = s * 0.3;
      ctx.fillStyle = dusk ? 'rgba(96,78,96,0.55)' : 'rgba(214,222,230,0.6)';
      ctx.beginPath(); ctx.ellipse(p.x + ox, p.y + oy + ry * 0.35, rx, ry, 0, 0, 7); ctx.fill();
      ctx.fillStyle = dusk ? 'rgba(244,178,138,0.62)' : 'rgba(252,250,244,0.68)';
      ctx.beginPath(); ctx.ellipse(p.x + ox - rx * 0.12, p.y + oy - ry * 0.22, rx * 0.86, ry * 0.82, 0, 0, 7); ctx.fill();
    }
  }
  // cloud sea pooling in the low valley at dawn/dusk
  if ((mission.timeOfDay > 0.6 || mission.timeOfDay < 0.18) && state.alt < 980) {
    for (let i = 0; i < 14; i++) {
      const cz = state.z + 900 + i * 620;
      const cx = valleyCentre(cz) + (hash2(i, 41) - 0.5) * 900;
      const p = cam.project(cx, 330 + hash2(i, 42) * 90, cz);
      if (!p) continue;
      const s = clamp(300 * p.scale, 16, 240);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = `rgba(246,238,228,${0.16 - k * 0.04})`;
        ctx.beginPath();
        ctx.ellipse(p.x + (k - 1) * s * 0.4, p.y + k * 3, s * (1 - k * 0.18), s * 0.13, 0, 0, 7);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawVillage(ctx, cam, v, pal, time, isTarget, suppliedCount) {
  const ends = runwayEnds(v);
  const shelf = terrainHeight(v.x, v.z);
  const perp = [Math.cos(v.runway), -Math.sin(v.runway)];
  const hw = ends.width / 2;
  const corners = [
    [ends.ax + perp[0] * hw, ends.az + perp[1] * hw], [ends.ax - perp[0] * hw, ends.az - perp[1] * hw],
    [ends.bx - perp[0] * hw, ends.bz - perp[1] * hw], [ends.bx + perp[0] * hw, ends.bz + perp[1] * hw],
  ].map(([x, z]) => cam.project(x, shelf + 1, z));
  if (corners.every(Boolean)) {
    // gravel apron, asphalt strip, painted threshold, centreline
    const apron = corners.map((p) => p);
    ctx.fillStyle = '#6d6252';
    ctx.beginPath();
    const cxp = apron.reduce((a, p) => a + p.x, 0) / 4, cyp = apron.reduce((a, p) => a + p.y, 0) / 4;
    apron.forEach((p, i) => {
      const x = cxp + (p.x - cxp) * 1.5, y = cyp + (p.y - cyp) * 1.5;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3f4145';
    ctx.beginPath(); ctx.moveTo(corners[0].x, corners[0].y);
    corners.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(245,240,225,0.92)';
    for (let i = 0; i < 9; i++) {
      const t0 = 0.06 + i * 0.105, t1 = t0 + 0.05;
      const a = cam.project(lerp(ends.ax, ends.bx, t0), shelf + 2, lerp(ends.az, ends.bz, t0));
      const b = cam.project(lerp(ends.ax, ends.bx, t1), shelf + 2, lerp(ends.az, ends.bz, t1));
      if (a && b) { ctx.lineWidth = Math.max(1, 3.4 * a.scale); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      for (const s of [1, -1]) {
        const p = cam.project(lerp(ends.ax, ends.bx, t) + perp[0] * hw * s, shelf + 3, lerp(ends.az, ends.bz, t) + perp[1] * hw * s);
        if (!p) continue;
        const lit = isTarget || suppliedCount > 0;
        if (lit) {
          ctx.fillStyle = 'rgba(255,205,110,0.28)';
          ctx.beginPath(); ctx.arc(p.x, p.y, clamp(7 * p.scale, 2, 11), 0, 7); ctx.fill();
        }
        ctx.fillStyle = lit ? '#ffd76a' : 'rgba(255,220,150,0.7)';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(2.6 * p.scale, 1, 5), 0, 7); ctx.fill();
      }
    }
  }
  // houses: 3D boxes with two roof planes, chimneys, lit windows.
  // A village you have supplied burns brighter — your deliveries show.
  const houses = villageHouses(v)
    .map((house) => ({ house, p: cam.project(house.x, terrainHeight(house.x, house.z), house.z) }))
    .filter((e) => e.p && e.p.depth < 5600)
    .sort((a, b) => b.p.depth - a.p.depth);
  for (const { house, p } of houses) {
    const s = p.scale;
    const bw = house.w * s, bh = house.h * s;
    if (bw < 1.6) continue;
    const depthOff = bw * 0.34;
    // side wall (shaded), front wall (lit)
    ctx.fillStyle = shade(v.hue, 0.62);
    ctx.beginPath();
    ctx.moveTo(p.x + bw / 2, p.y); ctx.lineTo(p.x + bw / 2 + depthOff, p.y - bh * 0.24);
    ctx.lineTo(p.x + bw / 2 + depthOff, p.y - bh * 1.24); ctx.lineTo(p.x + bw / 2, p.y - bh);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = v.hue;
    ctx.fillRect(p.x - bw / 2, p.y - bh, bw, bh);
    // roof planes
    ctx.fillStyle = '#4e342c';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - bh - bw * 0.36); ctx.lineTo(p.x + bw * 0.64 + depthOff, p.y - bh - bw * 0.36 - bh * 0.24);
    ctx.lineTo(p.x + bw / 2 + depthOff, p.y - bh * 1.24); ctx.lineTo(p.x + bw * 0.64, p.y - bh);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#6b4638';
    ctx.beginPath();
    ctx.moveTo(p.x - bw * 0.64, p.y - bh); ctx.lineTo(p.x, p.y - bh - bw * 0.36); ctx.lineTo(p.x + bw * 0.64, p.y - bh);
    ctx.closePath(); ctx.fill();
    // snow cap on the roof ridge
    ctx.strokeStyle = 'rgba(240,244,248,0.85)'; ctx.lineWidth = Math.max(1, 2 * s);
    ctx.beginPath(); ctx.moveTo(p.x - bw * 0.2, p.y - bh - bw * 0.27); ctx.lineTo(p.x + bw * 0.2, p.y - bh - bw * 0.27); ctx.stroke();
    // chimney + smoke
    if (bw > 7) {
      ctx.fillStyle = '#5a4a42';
      ctx.fillRect(p.x + bw * 0.22, p.y - bh - bw * 0.42, bw * 0.13, bw * 0.3);
      ctx.fillStyle = 'rgba(232,230,226,0.4)';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(p.x + bw * 0.3 + i * bw * 0.1, p.y - bh - bw * (0.5 + i * 0.22), bw * (0.09 + i * 0.05), bw * 0.07, 0, 0, 7);
        ctx.fill();
      }
    }
    const glow = suppliedCount > 0 ? 1 : 0.82;
    ctx.fillStyle = `rgba(255,205,110,${0.95 * glow})`;
    ctx.fillRect(p.x - bw * 0.3, p.y - bh * 0.64, Math.max(1, bw * 0.17), Math.max(1, bh * 0.24));
    ctx.fillRect(p.x + bw * 0.13, p.y - bh * 0.64, Math.max(1, bw * 0.17), Math.max(1, bh * 0.24));
    if (bw > 10) { // door
      ctx.fillStyle = '#3d2c24';
      ctx.fillRect(p.x - bw * 0.07, p.y - bh * 0.42, bw * 0.14, bh * 0.42);
    }
  }
  // church / signal tower at the village heart
  const tp = cam.project(v.x + 150, shelf, v.z - 120);
  if (tp && tp.depth < 5200) {
    const s = tp.scale, tw = 15 * s, th = 44 * s;
    if (tw > 2) {
      ctx.fillStyle = shade(v.hue, 0.85);
      ctx.fillRect(tp.x - tw / 2, tp.y - th, tw, th);
      ctx.fillStyle = '#3f4a56';
      ctx.beginPath();
      ctx.moveTo(tp.x - tw * 0.72, tp.y - th); ctx.lineTo(tp.x, tp.y - th - tw * 1.5); ctx.lineTo(tp.x + tw * 0.72, tp.y - th);
      ctx.closePath(); ctx.fill();
      const beaconOn = Math.sin(time * 2.2 + v.x) > 0.55;
      ctx.fillStyle = beaconOn ? '#ff5a4a' : 'rgba(255,90,74,0.35)';
      ctx.beginPath(); ctx.arc(tp.x, tp.y - th - tw * 1.5, Math.max(1.4, 2.6 * s), 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,205,110,0.95)';
      ctx.fillRect(tp.x - tw * 0.18, tp.y - th * 0.82, tw * 0.36, th * 0.2);
    }
  }
  if (isTarget) {
    const p = cam.project(v.x, shelf, v.z);
    const top = cam.project(v.x, shelf + 540, v.z);
    if (p && top) {
      const grad = ctx.createLinearGradient(0, top.y, 0, p.y);
      grad.addColorStop(0, 'rgba(255,215,106,0)');
      grad.addColorStop(1, `rgba(255,215,106,${0.3 + Math.sin(time * 2.4) * 0.09})`);
      ctx.fillStyle = grad;
      const wid = clamp(26 * p.scale, 3, 42);
      ctx.fillRect(p.x - wid / 2, top.y, wid, p.y - top.y);
    }
  }
}

function shade(hex, f) {
  const [r, g, b] = hexRgb(hex);
  return `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
}

// The aeroplane: a high-wing mountain courier in cream and rescue red,
// seen from behind-above. Layered fuselage shading, wing with ailerons
// and flap lines, struts, cabin glass with frames, exhausts, gear legs
// with wheels and spats, tail feathers, nav lights and registration.
export function drawAircraft(ctx, w, h, state, time) {
  const cx = w / 2, cy = h * 0.575 - state.pitch * 74;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.roll * 0.9);
  const squash = 1 - Math.abs(state.pitch) * 0.16;
  ctx.scale(1.04, 1.04 * squash);

  // soft shadow of the wing on the fuselage / ground hint
  ctx.fillStyle = 'rgba(18,20,26,0.22)';
  ctx.beginPath(); ctx.ellipse(6, 66, 120, 13, 0, 0, 7); ctx.fill();

  // tailplane with elevator line and trim tab
  const tailGrad = ctx.createLinearGradient(-64, 0, 64, 0);
  tailGrad.addColorStop(0, '#7e2a25'); tailGrad.addColorStop(0.5, '#b23c33'); tailGrad.addColorStop(1, '#7e2a25');
  ctx.fillStyle = tailGrad;
  ctx.beginPath();
  ctx.moveTo(-66, 30); ctx.lineTo(-30, 22); ctx.lineTo(30, 22); ctx.lineTo(66, 30);
  ctx.lineTo(58, 42); ctx.lineTo(-58, 42); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,20,18,0.55)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(-58, 36); ctx.lineTo(58, 36); ctx.stroke();
  ctx.fillStyle = '#f3e6c8';
  ctx.fillRect(-66, 29, 13, 11); ctx.fillRect(53, 29, 13, 11);

  // vertical fin + rudder, cream flash, registration
  ctx.fillStyle = '#a83a32';
  ctx.beginPath();
  ctx.moveTo(-8, 34); ctx.quadraticCurveTo(-10, -6, -2, -40);
  ctx.quadraticCurveTo(3, -46, 8, -38); ctx.quadraticCurveTo(12, -4, 10, 34);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f3e6c8';
  ctx.beginPath();
  ctx.moveTo(-3, 30); ctx.quadraticCurveTo(-4, -4, 0, -34); ctx.lineTo(5, -30);
  ctx.quadraticCurveTo(6, 2, 6, 30); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,20,18,0.6)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(7, -34); ctx.quadraticCurveTo(10, 0, 9, 32); ctx.stroke();
  ctx.save();
  ctx.translate(1.5, 12); ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#7e2a25'; ctx.font = '800 8.5px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.fillText('LL-07', 0, 3);
  ctx.restore();

  // main wing: tapered, dihedral, aileron + flap hinge lines, tips
  const wingGrad = ctx.createLinearGradient(-205, 0, 205, 0);
  wingGrad.addColorStop(0, '#7e2a25'); wingGrad.addColorStop(0.32, '#b23c33');
  wingGrad.addColorStop(0.5, '#c94a3e'); wingGrad.addColorStop(0.68, '#b23c33'); wingGrad.addColorStop(1, '#7e2a25');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-208, -14); ctx.quadraticCurveTo(-120, -26, -42, -27);
  ctx.lineTo(42, -27); ctx.quadraticCurveTo(120, -26, 208, -14);
  ctx.lineTo(200, 2); ctx.quadraticCurveTo(110, -8, 40, -9);
  ctx.lineTo(-40, -9); ctx.quadraticCurveTo(-110, -8, -200, 2);
  ctx.closePath(); ctx.fill();
  // leading-edge highlight
  ctx.strokeStyle = 'rgba(255,214,170,0.75)'; ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-206, -13); ctx.quadraticCurveTo(-120, -25, -42, -26);
  ctx.lineTo(42, -26); ctx.quadraticCurveTo(120, -25, 206, -13); ctx.stroke();
  // hinge lines + rib stitching
  ctx.strokeStyle = 'rgba(70,24,20,0.55)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(-196, -4); ctx.quadraticCurveTo(-110, -13, -44, -14); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(196, -4); ctx.quadraticCurveTo(110, -13, 44, -14); ctx.stroke();
  ctx.strokeStyle = 'rgba(70,24,20,0.3)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 6; i++) {
    const x = i * 27;
    ctx.beginPath(); ctx.moveTo(-x, -24 + i * 1.1); ctx.lineTo(-x, -10 + i * 0.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, -24 + i * 1.1); ctx.lineTo(x, -10 + i * 0.9); ctx.stroke();
  }
  // cream tips + rescue crosses
  ctx.fillStyle = '#f3e6c8';
  ctx.beginPath(); ctx.moveTo(-208, -14); ctx.lineTo(-172, -19); ctx.lineTo(-172, -5); ctx.lineTo(-200, 2); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(208, -14); ctx.lineTo(172, -19); ctx.lineTo(172, -5); ctx.lineTo(200, 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c0392b';
  for (const sx of [-1, 1]) {
    const x = sx * 189;
    ctx.fillRect(x - 2.4, -16, 4.8, 13); ctx.fillRect(x - 6.5, -11.8, 13, 4.8);
  }
  // struts with jury struts
  ctx.strokeStyle = '#54423a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-24, 30); ctx.lineTo(-112, -8); ctx.moveTo(24, 30); ctx.lineTo(112, -8); ctx.stroke();
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(-68, 11); ctx.lineTo(-70, -12); ctx.moveTo(68, 11); ctx.lineTo(70, -12); ctx.stroke();

  // fuselage: rounded, shaded, cheatline, panel lines, exhausts
  const fus = ctx.createLinearGradient(-30, 0, 30, 0);
  fus.addColorStop(0, '#c9a878'); fus.addColorStop(0.28, '#f7ecd2');
  fus.addColorStop(0.55, '#efdcb6'); fus.addColorStop(1, '#a87f52');
  ctx.fillStyle = fus;
  ctx.beginPath();
  ctx.moveTo(0, -58);
  ctx.bezierCurveTo(25, -50, 32, -16, 29, 16);
  ctx.bezierCurveTo(26, 42, 13, 52, 0, 52);
  ctx.bezierCurveTo(-13, 52, -26, 42, -29, 16);
  ctx.bezierCurveTo(-32, -16, -25, -50, 0, -58);
  ctx.fill();
  ctx.strokeStyle = 'rgba(110,80,50,0.45)'; ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.ellipse(0, 22, 27, 9, 0, 0.15, Math.PI - 0.15); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, -2, 30, 10, 0, 0.15, Math.PI - 0.15); ctx.stroke();
  // cheatline sweeping to the tail
  ctx.fillStyle = '#a83a32';
  ctx.beginPath();
  ctx.moveTo(-29, 6); ctx.quadraticCurveTo(0, 13, 29, 6); ctx.lineTo(28, 16);
  ctx.quadraticCurveTo(0, 23, -28, 16); ctx.closePath(); ctx.fill();
  // cabin glass with frames and sky reflection
  const glass = ctx.createLinearGradient(-18, -52, 18, -18);
  glass.addColorStop(0, '#7fb2cc'); glass.addColorStop(0.45, '#2c4a63'); glass.addColorStop(1, '#16283a');
  ctx.fillStyle = glass;
  ctx.beginPath(); ctx.ellipse(0, -34, 18.5, 17, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#3a2e26'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.ellipse(0, -34, 18.5, 17, 0, 0, 7); ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -51); ctx.lineTo(0, -17); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-18, -36); ctx.quadraticCurveTo(0, -31, 18, -36); ctx.stroke();
  ctx.fillStyle = 'rgba(210,238,250,0.65)';
  ctx.beginPath(); ctx.ellipse(-7, -41, 6.5, 8, -0.45, 0, 7); ctx.fill();
  // side windows
  ctx.fillStyle = '#24405a';
  ctx.beginPath(); ctx.ellipse(-24, -12, 5.5, 8, 0.25, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(24, -12, 5.5, 8, -0.25, 0, 7); ctx.fill();
  // exhaust stubs + heat shimmer hint
  ctx.fillStyle = '#4a3a32';
  ctx.fillRect(-30, 26, 7, 5); ctx.fillRect(23, 26, 7, 5);
  // cargo door outline
  ctx.strokeStyle = 'rgba(110,80,50,0.6)'; ctx.lineWidth = 1.4;
  ctx.strokeRect(-15, 26, 30, 20);
  ctx.fillStyle = '#7e2a25'; ctx.fillRect(-2, 34, 4, 3);

  // gear: legs, oleos, wheels with hubs, tailwheel
  ctx.strokeStyle = '#453630'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-17, 38); ctx.lineTo(-38, 62); ctx.moveTo(17, 38); ctx.lineTo(38, 62); ctx.stroke();
  ctx.strokeStyle = '#8a929c'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-31, 54); ctx.lineTo(-38, 62); ctx.moveTo(31, 54); ctx.lineTo(38, 62); ctx.stroke();
  for (const sx of [-1, 1]) {
    const x = sx * 40;
    ctx.fillStyle = '#1e2126';
    ctx.beginPath(); ctx.ellipse(x, 68, 9, 13, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#c8ccd2';
    ctx.beginPath(); ctx.ellipse(x, 68, 4, 6, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#a83a32';
    ctx.beginPath(); ctx.ellipse(x, 68, 1.8, 2.8, 0, 0, 7); ctx.fill();
    // spat fairing over the top of the wheel
    ctx.fillStyle = '#e8d5ae';
    ctx.beginPath(); ctx.ellipse(x, 58, 10, 6, 0, Math.PI, 0); ctx.fill();
  }
  ctx.fillStyle = '#1e2126';
  ctx.beginPath(); ctx.ellipse(0, 55, 4, 6, 0, 0, 7); ctx.fill();

  // nav lights + strobe + beacon
  const blink = Math.sin(time * 6) > 0.55;
  ctx.fillStyle = '#ff4a3d'; ctx.beginPath(); ctx.arc(-206, -7, 4.4, 0, 7); ctx.fill();
  ctx.fillStyle = '#3dff7a'; ctx.beginPath(); ctx.arc(206, -7, 4.4, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,74,61,0.3)'; ctx.beginPath(); ctx.arc(-206, -7, 10, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(61,255,122,0.3)'; ctx.beginPath(); ctx.arc(206, -7, 10, 0, 7); ctx.fill();
  if (blink) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.arc(0, -44, 5, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath(); ctx.arc(0, -44, 13, 0, 7); ctx.fill();
  }
  ctx.restore();
}

// Cockpit: riveted metal frame, glareshield, yoke that moves with the
// controls, throttle quadrant, compass ball, glass reflections and a
// blurred propeller. Instruments are drawn by instruments.js.
export function drawCockpitFrame(ctx, w, h, state, time) {
  ctx.save();
  ctx.translate(w / 2, h * 0.46);
  ctx.rotate(state.roll * 0.1);
  ctx.translate(-w / 2, -h * 0.46);

  // propeller blur disc + spinner hint
  if (state.throttle > 0.04) {
    const px = w / 2, py = h * 0.54;
    ctx.save();
    ctx.globalAlpha = 0.04 + state.throttle * 0.05;
    ctx.fillStyle = '#20242a';
    ctx.beginPath(); ctx.ellipse(px, py, 250, 238, 0, 0, 7); ctx.fill();
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = '#14171c'; ctx.lineWidth = 30;
    const a0 = time * 22 % (Math.PI * 2);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(px, py, 232, a0 + i * 2.1, a0 + i * 2.1 + 0.85);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#8c2f2a';
    ctx.beginPath(); ctx.ellipse(px, py, 17, 15, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,190,0.7)';
    ctx.beginPath(); ctx.ellipse(px - 5, py - 5, 6, 5, -0.5, 0, 7); ctx.fill();
  }

  // glareshield + panel body with brushed-metal gradient
  const panelGrad = ctx.createLinearGradient(0, h * 0.6, 0, h);
  panelGrad.addColorStop(0, '#39414d'); panelGrad.addColorStop(0.25, '#262d38'); panelGrad.addColorStop(1, '#161c25');
  ctx.fillStyle = panelGrad;
  ctx.beginPath();
  ctx.moveTo(0, h); ctx.lineTo(0, h * 0.6); ctx.lineTo(w * 0.15, h * 0.705);
  ctx.lineTo(w * 0.85, h * 0.705); ctx.lineTo(w, h * 0.6); ctx.lineTo(w, h);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#46505e';
  ctx.beginPath();
  ctx.moveTo(w * 0.13, h * 0.695); ctx.lineTo(w * 0.87, h * 0.695);
  ctx.lineTo(w * 0.85, h * 0.72); ctx.lineTo(w * 0.15, h * 0.72);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.5)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(w * 0.13, h * 0.695); ctx.lineTo(w * 0.87, h * 0.695); ctx.stroke();

  // windshield posts with rivets
  const post = (x0, y0, x1, y1, width) => {
    ctx.strokeStyle = '#1b212b'; ctx.lineWidth = width; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = 'rgba(150,164,182,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0 - width * 0.22, y0); ctx.lineTo(x1 - width * 0.22, y1); ctx.stroke();
    ctx.fillStyle = '#9aa6b4';
    for (let i = 1; i <= 6; i++) {
      const t = i / 7;
      ctx.beginPath(); ctx.arc(lerp(x0, x1, t), lerp(y0, y1, t), 2.1, 0, 7); ctx.fill();
    }
  };
  post(w * 0.045, h * 0.72, w * 0.19, -10, 30);
  post(w * 0.955, h * 0.72, w * 0.81, -10, 30);
  post(w / 2, h * 0.7, w / 2, -10, 15);
  // top frame
  ctx.fillStyle = '#1b212b';
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = '#9aa6b4';
  for (let x = 26; x < w; x += 52) { ctx.beginPath(); ctx.arc(x, 8, 2, 0, 7); ctx.fill(); }

  // glass reflections: two soft diagonal sheens
  ctx.save();
  ctx.globalAlpha = 0.035; ctx.fillStyle = '#eaf4ff';
  ctx.beginPath();
  ctx.moveTo(w * 0.22, 0); ctx.lineTo(w * 0.4, 0); ctx.lineTo(w * 0.24, h * 0.7); ctx.lineTo(w * 0.1, h * 0.7);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w * 0.62, 0); ctx.lineTo(w * 0.72, 0); ctx.lineTo(w * 0.58, h * 0.7); ctx.lineTo(w * 0.5, h * 0.7);
  ctx.closePath(); ctx.fill();
  ctx.restore();

  // compass ball on the glareshield
  const cbx = w / 2, cby = h * 0.665;
  ctx.fillStyle = '#10151d';
  ctx.beginPath(); ctx.arc(cbx, cby, 21, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.8)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cbx, cby, 21, 0, 7); ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.arc(cbx, cby, 18, 0, 7); ctx.clip();
  ctx.translate(cbx, cby); ctx.rotate(-state.heading);
  ctx.fillStyle = '#e8e2d2'; ctx.font = '800 13px Arial, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('N', 0, -6);
  ctx.fillStyle = '#c94f42';
  ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(4, -9); ctx.lineTo(-4, -9); ctx.closePath(); ctx.fill();
  ctx.restore();

  // yoke: column + ram's-horn wheel, turns and pushes with the controls
  const yokeX = w * 0.5 + state.roll * 16;
  const yokeY = h * 0.93 - state.pitch * 34;
  ctx.strokeStyle = '#2c333f'; ctx.lineWidth = 15; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(w * 0.5, h * 1.02); ctx.lineTo(yokeX, yokeY + 26); ctx.stroke();
  ctx.save();
  ctx.translate(yokeX, yokeY); ctx.rotate(state.roll * 0.85);
  ctx.strokeStyle = '#171c24'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.arc(0, 0, 62, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
  ctx.strokeStyle = 'rgba(160,176,196,0.4)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(0, 0, 68, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
  ctx.fillStyle = '#232a35';
  ctx.beginPath(); ctx.roundRect(-34, -15, 68, 32, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.65)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.roundRect(-34, -15, 68, 32, 9); ctx.stroke();
  ctx.fillStyle = '#d8b25c'; ctx.font = '800 11px Arial, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('LAST LIGHT', 0, 4);
  ctx.fillStyle = '#c94f42';
  ctx.beginPath(); ctx.arc(-52, -34, 6, 0, 7); ctx.fill();
  ctx.restore();

  // throttle quadrant: lever travels with actual throttle
  const qx = w * 0.585, qy = h * 0.9;
  ctx.fillStyle = '#1d242f';
  ctx.beginPath(); ctx.roundRect(qx - 52, qy - 88, 104, 128, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.55)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.roundRect(qx - 52, qy - 88, 104, 128, 12); ctx.stroke();
  ctx.fillStyle = '#d8b25c'; ctx.font = '800 11px Arial, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('THROTTLE', qx, qy - 68);
  ctx.strokeStyle = '#0f141c'; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(qx, qy + 22); ctx.lineTo(qx, qy - 44); ctx.stroke();
  const leverY = qy + 22 - state.throttle * 66;
  ctx.strokeStyle = '#3a4452'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(qx, qy + 30); ctx.lineTo(qx, leverY); ctx.stroke();
  ctx.fillStyle = '#14181f';
  ctx.beginPath(); ctx.ellipse(qx, leverY - 6, 17, 13, 0, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(220,232,245,0.5)';
  ctx.beginPath(); ctx.ellipse(qx - 5, leverY - 11, 6, 4, -0.5, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(243,230,200,0.75)'; ctx.font = '700 10px Arial, sans-serif';
  ctx.fillText('FULL', qx + 34, qy - 40);
  ctx.fillText('IDLE', qx + 34, qy + 24);

  // placard
  ctx.fillStyle = 'rgba(216,178,92,0.9)'; ctx.font = '700 10.5px Arial, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('LL-07 · VALLEY RESCUE SERVICE', w * 0.155, h * 0.745);
  ctx.restore();
}

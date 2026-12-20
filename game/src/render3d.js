// render3d.js — LAST LIGHT's valley renderer (v4, R2 visual polish).
// Intentionally designed low-poly, not attempted photorealism: warm
// last-light against dark storm cloud is the game's visual signature.
// v4 deepens the art direction without new systems: stronger terrain
// shading and aerial perspective, denser forest, varied sculpted
// clouds (towering storm cells vs. fair-weather domes), a fiercer
// sunset/dark-cloud contrast, and a cockpit with real depth — inset
// panel, bevelled posts, no translucent rectangles. Seamless two-ring
// terrain, strata rock, snowfields, a glinting river, 3D villages with
// lit windows, and a rear three-quarter rescue aeroplane whose
// direction reads at a glance. No library, no assets: the world you
// see is the world you hit.

import { terrainHeight, valleyCentre, villageHouses, runwayEnds, hash2, pineAt } from './world.js';
import { VILLAGES } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function skyPalette(t) {
  const stops = [
    { t: 0.0, top: '#1d2c52', mid: '#7d86a8', low: '#f2a65e', sun: '#ffe0ae', fog: '#cfa98a' },
    { t: 0.35, top: '#2563a8', mid: '#8fc3e2', low: '#eef0d8', sun: '#fff6d8', fog: '#bfd6dd' },
    { t: 0.62, top: '#2a4a8c', mid: '#93a4c6', low: '#ffb45e', sun: '#ffd28e', fog: '#d3b18e' },
    { t: 0.85, top: '#141e42', mid: '#5e4468', low: '#f2763f', sun: '#ffa055', fog: '#9c7268' },
    { t: 1.0, top: '#070f24', mid: '#1f2a48', low: '#5e3d50', sun: '#e8e4d8', fog: '#42465e' },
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
  const grain = hash2(Math.floor(x / 47), Math.floor(z / 47)) * 0.14
    + hash2(Math.floor(x / 13), Math.floor(z / 13)) * 0.06;
  // rock strata: bands follow height so cliffs read as layered stone
  const strata = 0.92 + 0.16 * Math.sin(height * 0.055 + hash2(Math.floor(x / 500), Math.floor(z / 500)) * 3);
  let c;
  const snowLine = 1120 + hash2(Math.floor(x / 300), Math.floor(z / 300)) * 280;
  if (height > snowLine && slope < 1.0) c = [246, 249, 253];
  else if (height > snowLine - 140 && slope < 0.55) c = [218, 226, 238]; // snow patches
  else if (slope > 1.05) c = [124 * strata, 104 * strata, 94 * strata];
  else if (height > 1000) c = slope > 0.55 ? [146 * strata, 126 * strata, 108 * strata] : [84, 112, 74];
  else if (height > 640) c = slope > 0.65 ? [116 * strata, 106 * strata, 82 * strata] : [40, 88, 50];
  else if (height > 300) c = slope > 0.8 ? [102, 98, 72] : [32, 80, 44];
  else if (height > 150) c = [52, 110, 54];
  else c = [88, 140, 70];
  if (height < 140 && Math.abs(x - valleyCentre(z)) < 320) c = [142, 150, 92]; // meadow banks
  // v4: altitude tint — high ground cools toward blue-grey, the valley
  // floor stays warm, so depth reads even before fog is applied.
  const cool = clamp((height - 500) / 1100, 0, 0.34);
  c = [c[0] * (1 - cool * 0.55), c[1] * (1 - cool * 0.18), c[2] * (1 + cool * 0.5)];
  const warm = timeOfDay > 0.6 ? 1.13 : timeOfDay < 0.2 ? 1.06 : 1.0;
  // v4: wider light range — sunlit faces glow, shadow faces fall deep.
  const s = clamp(0.34 + sunDot * 1.18, 0.27, 1.46) * (0.9 + grain);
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
    const lowSun = mission.timeOfDay > 0.55 || mission.timeOfDay < 0.18;
    const R = lowSun ? 430 : 280;
    const g = ctx.createRadialGradient(sunP.x, sunP.y, 4, sunP.x, sunP.y, R);
    g.addColorStop(0, pal.sun); g.addColorStop(0.14, 'rgba(255,190,120,0.62)');
    g.addColorStop(0.45, 'rgba(255,150,90,0.22)'); g.addColorStop(1, 'rgba(255,140,80,0)');
    ctx.globalAlpha = 0.95; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sunP.x, sunP.y, R, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = pal.sun; ctx.beginPath(); ctx.arc(sunP.x, sunP.y, lowSun ? 30 : 23, 0, 7); ctx.fill();
    // horizontal haze band through the sun — the last-light signature
    if (lowSun) {
      const hg = ctx.createLinearGradient(0, sunP.y - 46, 0, sunP.y + 46);
      hg.addColorStop(0, 'rgba(255,170,100,0)'); hg.addColorStop(0.5, 'rgba(255,170,100,0.2)'); hg.addColorStop(1, 'rgba(255,170,100,0)');
      ctx.fillStyle = hg; ctx.fillRect(0, sunP.y - 46, w, 92);
    }
  }
  // distant ridge silhouettes: three aerial-perspective layers so the
  // horizon has depth before the terrain mesh even starts
  drawRidgeSilhouettes(ctx, cam, state, mission, pal);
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
  drawTerrainRing(ctx, cam, state, 112, 4300, 0, pal, sunVec, fogFar, mission.timeOfDay);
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

function drawRidgeSilhouettes(ctx, cam, state, mission, pal) {
  const layers = [
    { dist: 15000, base: 1500, amp: 1500, mix: 0.78 },
    { dist: 11800, base: 1150, amp: 1250, mix: 0.6 },
    { dist: 9200, base: 850, amp: 1000, mix: 0.42 },
  ];
  const fog = pal.fog.match(/\d+/g).map(Number);
  const dark = mission.timeOfDay > 0.72 ? [30, 36, 60] : [44, 66, 88];
  for (const L of layers) {
    const pts = [];
    for (let i = 0; i <= 44; i++) {
      const a = state.heading + (i / 44 - 0.5) * 2.5;
      const wx = state.x + Math.sin(a) * L.dist, wz = state.z + Math.cos(a) * L.dist;
      const peak = L.base + (Math.sin(wx * 0.00031 + wz * 0.00017) * 0.5 + 0.5) * L.amp
        + hash2(Math.floor(wx / 1400), Math.floor(wz / 1400)) * L.amp * 0.45;
      const p = cam.project(wx, peak, wz);
      if (p) pts.push({ x: p.x, y: p.y, peak });
    }
    if (!pts.length) continue;
    ctx.fillStyle = `rgba(${dark.map((v, i) => Math.round(lerp(v, fog[i], L.mix))).join(',')},0.94)`;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, cam.h);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(cam.w, cam.h); ctx.closePath(); ctx.fill();
    // v4: pale snowfields catch the last light on the highest crests,
    // and a warm rim line separates each ridge from the sky behind it
    ctx.strokeStyle = mission.timeOfDay > 0.55
      ? `rgba(255,190,140,${0.28 - L.mix * 0.16})` : `rgba(240,246,252,${0.34 - L.mix * 0.18})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.stroke();
    ctx.fillStyle = `rgba(238,244,250,${0.5 - L.mix * 0.3})`;
    for (let i = 1; i < pts.length - 1; i++) {
      if (pts[i].peak > L.base + L.amp * 1.18 && pts[i].y < pts[i - 1].y && pts[i].y <= pts[i + 1].y) {
        ctx.beginPath();
        ctx.moveTo(pts[i].x - 17, pts[i].y + 10); ctx.lineTo(pts[i].x, pts[i].y + 1);
        ctx.lineTo(pts[i].x + 17, pts[i].y + 10); ctx.lineTo(pts[i].x + 6, pts[i].y + 7);
        ctx.lineTo(pts[i].x, pts[i].y + 12); ctx.lineTo(pts[i].x - 7, pts[i].y + 7);
        ctx.closePath(); ctx.fill();
      }
    }
  }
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
    // Expand each quad a hair past its edges: adjacent fills overlap
    // instead of leaving hairline gaps — the visible grid is gone.
    const cxp = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
    const cyp = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
    const grow = farRing ? 1.035 : 1.06;
    const ep = pts.map((p) => ({ x: cxp + (p.x - cxp) * grow, y: cyp + (p.y - cyp) * grow }));
    // Two triangles with slightly different light: facets read as
    // intentional low-poly planes, never as a spreadsheet grid.
    const base = terrainColor(hMid, slope, x + step / 2, z + step / 2, sunDot, timeOfDay);
    const tri = (a, b, c, shadeF) => {
      ctx.fillStyle = fogMix(base.map((v) => clamp(Math.round(v * shadeF), 0, 255)), pal.fog, fogF);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y);
      ctx.closePath(); ctx.fill();
    };
    const flip = hash2(q.gx, q.gz) > 0.5;
    // v4: stronger facet contrast so ridges and gullies model in light
    if (flip) { tri(ep[0], ep[1], ep[2], 1.05); tri(ep[0], ep[2], ep[3], 0.86); }
    else { tri(ep[0], ep[1], ep[3], 0.9); tri(ep[1], ep[2], ep[3], 1.08); }
    // forest speckle on near wooded quads: two-tone canopy flecks,
    // denser in v4 so wooded slopes read as forest, not paint
    if (!farRing && q.depth < 2400 && hMid > 130 && hMid < 1020 && slope < 0.9) {
      const n = 9;
      for (let i = 0; i < n; i++) {
        const fx = x + hash2(q.gx * 7 + i, q.gz * 3) * step;
        const fz = z + hash2(q.gx * 3, q.gz * 7 + i) * step;
        const p = cam.project(fx, terrainHeight(fx, fz) + 8, fz);
        if (!p) continue;
        const s = clamp(11 * p.scale, 0.9, 8.5);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(46,92,52,0.6)' : 'rgba(16,38,24,0.62)';
        ctx.beginPath(); ctx.ellipse(p.x, p.y, s, s * 0.62, 0, 0, 7); ctx.fill();
        if (s > 3.2) { // sunlit canopy tip
          ctx.fillStyle = 'rgba(120,168,96,0.5)';
          ctx.beginPath(); ctx.ellipse(p.x + s * 0.3, p.y - s * 0.3, s * 0.42, s * 0.3, 0, 0, 7); ctx.fill();
        }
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
  const R = 2500, cell = 90;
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
    const treeH = t.s * 3.0 * s;
    if (treeH < 3) continue;
    const fogF = clamp((t.depth - 800) / 3200, 0, 0.85);
    // long dusk shadow raking away from the sun
    ctx.fillStyle = 'rgba(18,28,22,0.4)';
    ctx.beginPath(); ctx.ellipse(base.x + treeH * (dusk ? 0.42 : 0.18), base.y, treeH * (dusk ? 0.55 : 0.36), treeH * 0.09, 0, 0, 7); ctx.fill();
    // trunk + three canopy tiers, lit side warmer
    ctx.fillStyle = fogMix([74, 54, 40], pal.fog, fogF);
    ctx.fillRect(base.x - Math.max(0.7, 1.1 * s), base.y - treeH * 0.22, Math.max(1.4, 2.2 * s), treeH * 0.22);
    for (let tier = 0; tier < 3; tier++) {
      const ty = base.y - treeH * (0.16 + tier * 0.27);
      const tw = treeH * (0.44 - tier * 0.1);
      const th = treeH * 0.44;
      ctx.fillStyle = fogMix(dusk ? [24, 46, 36] : [28, 66, 40], pal.fog, fogF);
      ctx.beginPath();
      ctx.moveTo(base.x - tw, ty); ctx.lineTo(base.x, ty - th); ctx.lineTo(base.x + tw, ty);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = fogMix(dusk ? [64, 88, 60] : [78, 132, 72], pal.fog, fogF);
      ctx.beginPath();
      ctx.moveTo(base.x, ty - th); ctx.lineTo(base.x + tw, ty); ctx.lineTo(base.x + tw * 0.18, ty);
      ctx.closePath(); ctx.fill();
      if (dusk && tier === 2) { // last light catches the treetop
        ctx.fillStyle = 'rgba(255,190,130,0.75)';
        ctx.beginPath(); ctx.arc(base.x, ty - th, Math.max(1, treeH * 0.045), 0, 7); ctx.fill();
      }
    }
  }
}

function drawStormWall(ctx, cam, state, storm, time) {
  ctx.save();
  // v4: one continuous band with a billowing top edge. The old row of
  // separate ellipses read as dark circles stamped on the glass.
  const pts = [];
  for (let i = 0; i < 15; i++) {
    const zz = state.z - 7000 + i * 1000;
    const base = cam.project(storm.wallX, terrainHeight(storm.wallX, zz), zz);
    const top = cam.project(storm.wallX, 2750 + hash2(i, 3) * 800, zz);
    if (base && top) pts.push({ base, top });
  }
  if (pts.length > 1) {
    const topY = Math.min(...pts.map(p => p.top.y));
    const baseY = Math.max(...pts.map(p => p.base.y));
    const grad = ctx.createLinearGradient(0, topY, 0, baseY);
    grad.addColorStop(0, 'rgba(20,24,42,0.78)');
    grad.addColorStop(0.5, 'rgba(34,38,58,0.62)');
    grad.addColorStop(1, 'rgba(54,56,74,0.36)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(pts[0].top.x, pts[0].top.y);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1].top, b = pts[i].top;
      ctx.quadraticCurveTo(a.x, a.y - 26, (a.x + b.x) / 2, (a.y + b.y) / 2 - 14);
    }
    ctx.lineTo(pts[pts.length - 1].base.x, pts[pts.length - 1].base.y);
    for (let i = pts.length - 2; i >= 0; i--) ctx.lineTo(pts[i].base.x, pts[i].base.y);
    ctx.closePath(); ctx.fill();
    // rain shafts hanging from the band
    ctx.fillStyle = 'rgba(150,164,188,0.13)';
    for (const p of pts) {
      const wid = clamp(900 * p.base.scale, 24, 170);
      ctx.fillRect(p.base.x - wid * 0.5, (p.base.y + p.top.y) / 2, wid, (p.base.y - p.top.y) / 2);
    }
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
  const dusk = mission.timeOfDay > 0.6 || mission.timeOfDay < 0.18;
  const stormy = mission.storm > 0.5;
  // v4: three cloud species — towering storm cells (dark, tall, anvil
  // top), fair domes (bright, round) and thin streaks — so the sky has
  // variety and volume instead of one repeated shape. Dark cells gain
  // weight as the storm builds; at dusk their rims burn against the
  // sunset, the LAST LIGHT signature.
  const cells = [];
  for (let i = 0; i < 30; i++) {
    const kind = hash2(i, 24);
    const isCell = stormy ? kind < 0.55 : kind < 0.22;
    const isStreak = !isCell && kind > 0.78;
    const cx = (hash2(i, 21) - 0.5) * 13000 + state.x * 0.92 + Math.sin(time * 0.01 + i) * 70;
    const cz = state.z + hash2(i, 22) * 10500 - 1600;
    const alt = isCell ? 2150 + hash2(i, 23) * 550 : isStreak ? 2600 + hash2(i, 23) * 500 : 2050 + hash2(i, 23) * 650;
    const p = cam.project(cx, alt, cz);
    if (!p || p.x < -520 || p.x > cam.w + 520) continue;
    cells.push({ i, p, isCell, isStreak });
  }
  cells.sort((a, b) => b.p.depth - a.p.depth);
  for (const { i, p, isCell, isStreak } of cells) {
    const s = clamp((isCell ? 270 : 240) * p.scale, 12, isCell ? 280 : 270);
    const tall = isCell ? 1.45 : isStreak ? 0.32 : 1.15;
    const wide = isStreak ? 3.6 : isCell ? 2.3 : 2.4;
    const lobes = isCell ? 9 : 6;
    const pts = [];
    for (let j = 0; j <= lobes; j++) {
      const t = j / lobes;
      const lx = (t - 0.5) * s * wide;
      // broad, billowing dome — never a pointed peak (a pointed dark
      // cloud reads as a floating mountain, as the first v4 cover showed)
      const dome = Math.pow(Math.sin(t * Math.PI), 0.9) * s * 0.5 * tall
        * (0.82 + hash2(i * 9 + j, 5) * 0.36);
      pts.push([p.x + lx, p.y - dome]);
    }
    const baseY = p.y + s * 0.16;
    const body = ctx.createLinearGradient(0, p.y - s * 0.6 * tall, 0, baseY + s * 0.1);
    if (isCell) {
      body.addColorStop(0, dusk ? 'rgba(208,164,154,0.92)' : 'rgba(156,160,182,0.92)');
      body.addColorStop(0.5, dusk ? 'rgba(142,112,132,0.94)' : 'rgba(112,116,140,0.94)');
      body.addColorStop(1, 'rgba(76,70,98,0.96)');
    } else if (stormy) { body.addColorStop(0, 'rgba(88,92,112,0.82)'); body.addColorStop(1, 'rgba(40,44,60,0.88)'); }
    else if (dusk) { body.addColorStop(0, 'rgba(252,202,152,0.88)'); body.addColorStop(0.55, 'rgba(200,138,138,0.8)'); body.addColorStop(1, 'rgba(92,72,100,0.82)'); }
    else { body.addColorStop(0, 'rgba(255,253,246,0.92)'); body.addColorStop(1, 'rgba(172,192,212,0.84)'); }
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], baseY);
    for (let j = 0; j < pts.length; j++) {
      const [x, y] = pts[j];
      if (j === 0) ctx.quadraticCurveTo(x, y, x + s * 0.22, y + s * 0.06);
      else {
        const [px, py] = pts[j - 1];
        ctx.quadraticCurveTo(px + s * 0.2, Math.min(py, y) - s * 0.16 * tall, x, y + s * 0.04);
      }
    }
    ctx.quadraticCurveTo(p.x + s * wide * 0.52, baseY, p.x + s * wide * 0.4, baseY + s * 0.05);
    ctx.lineTo(p.x - s * wide * 0.4, baseY + s * 0.05);
    ctx.quadraticCurveTo(p.x - s * wide * 0.52, baseY, pts[0][0], baseY);
    ctx.closePath(); ctx.fill();
    // inner shading lobes: darker puffs low, brighter puffs high —
    // the volume cue that stops clouds reading as flat cut-outs
    for (let j = 1; j < lobes; j++) {
      const [x, y] = pts[j];
      const r = s * (0.16 + hash2(i * 13 + j, 8) * 0.14);
      ctx.fillStyle = isCell ? 'rgba(24,26,40,0.28)' : dusk ? 'rgba(120,84,104,0.22)' : 'rgba(150,172,198,0.25)';
      ctx.beginPath(); ctx.ellipse(x, (y + baseY) / 2 + s * 0.06, r * 1.5, r * 0.72, 0, 0, 7); ctx.fill();
      ctx.fillStyle = isCell ? 'rgba(150,140,160,0.2)' : dusk ? 'rgba(255,222,178,0.34)' : 'rgba(255,255,250,0.4)';
      ctx.beginPath(); ctx.ellipse(x - r * 0.3, y + r * 0.55, r * 1.15, r * 0.55, 0, 0, 7); ctx.fill();
    }
    // lit rim along the dome — fiercest where dark cell meets sunset
    ctx.strokeStyle = isCell && dusk ? 'rgba(255,186,124,0.8)'
      : dusk ? 'rgba(255,220,166,0.85)' : 'rgba(255,255,252,0.85)';
    ctx.lineWidth = Math.max(1.1, s * 0.038);
    ctx.beginPath();
    pts.forEach(([x, y], j) => { if (j === 0) ctx.moveTo(x, y + 2); else ctx.lineTo(x, y + 2); });
    ctx.stroke();
    // shaded belly; storm cells trail a rain veil
    ctx.fillStyle = isCell ? 'rgba(20,22,36,0.42)' : stormy ? 'rgba(28,32,46,0.35)' : 'rgba(90,90,120,0.2)';
    ctx.beginPath(); ctx.ellipse(p.x, baseY + s * 0.02, s * wide * 0.4, s * 0.13, 0, 0, 7); ctx.fill();
    if (isCell && s > 46) {
      const veil = ctx.createLinearGradient(0, baseY, 0, baseY + s * 0.85);
      veil.addColorStop(0, 'rgba(140,154,182,0.26)'); veil.addColorStop(1, 'rgba(140,154,182,0)');
      ctx.fillStyle = veil;
      ctx.fillRect(p.x - s * 0.62, baseY, s * 1.24, s * 0.85);
    }
  }
  // cloud sea pooling in the low valley at dawn/dusk
  if ((mission.timeOfDay > 0.6 || mission.timeOfDay < 0.18) && state.alt < 1050) {
    for (let i = 0; i < 14; i++) {
      const cz = state.z + 900 + i * 620;
      const cx = valleyCentre(cz) + (hash2(i, 41) - 0.5) * 900;
      const p = cam.project(cx, 330 + hash2(i, 42) * 90, cz);
      if (!p) continue;
      const s = clamp(320 * p.scale, 16, 260);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = `rgba(248,226,204,${0.15 - k * 0.04})`;
        ctx.beginPath();
        ctx.ellipse(p.x + (k - 1) * s * 0.42, p.y + k * 3, s * (1 - k * 0.18), s * 0.12, 0, 0, 7);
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
  // LAST LIGHT made visible: a village you have rescued burns warm —
  // a pool of lamplight on the snow and every window lit. A village
  // still waiting sits dim, a few windows only. Keeping the lights
  // burning is the whole game, so the difference must read at a glance.
  const vp = cam.project(v.x, shelf, v.z);
  if (vp && vp.depth < 6200) {
    const lit = suppliedCount > 0;
    const poolR = clamp((lit ? 340 : 170) * vp.scale, 6, 190);
    const pool = ctx.createRadialGradient(vp.x, vp.y, 2, vp.x, vp.y, poolR);
    pool.addColorStop(0, lit ? 'rgba(255,196,110,0.34)' : 'rgba(255,196,110,0.1)');
    pool.addColorStop(1, 'rgba(255,196,110,0)');
    ctx.fillStyle = pool;
    ctx.beginPath(); ctx.ellipse(vp.x, vp.y, poolR, poolR * 0.34, 0, 0, 7); ctx.fill();
  }
  // houses: 3D boxes with two roof planes, chimneys, lit windows.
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
    const rescued = suppliedCount > 0;
    if (rescued && bw > 6) { // lamplight halo spilling from the windows
      ctx.fillStyle = 'rgba(255,196,110,0.22)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y - bh * 0.5, bw * 0.85, bh * 0.62, 0, 0, 7); ctx.fill();
    }
    ctx.fillStyle = rescued ? 'rgba(255,214,130,1)' : 'rgba(255,205,110,0.55)';
    ctx.fillRect(p.x - bw * 0.3, p.y - bh * 0.64, Math.max(1, bw * 0.17), Math.max(1, bh * 0.24));
    if (rescued || hash2(house.x, house.z) > 0.45) {
      ctx.fillRect(p.x + bw * 0.13, p.y - bh * 0.64, Math.max(1, bw * 0.17), Math.max(1, bh * 0.24));
    }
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

// The aeroplane from behind and slightly above — tail nearest the
// camera, fuselage tapering forward to the cowling and propeller, so
// nose, tail and direction of travel read instantly. Cream and rescue
// red, warm rim light on the sun side, dark outline against terrain.
export function drawAircraft(ctx, w, h, state, time) {
  const cx = w / 2, cy = h * 0.565 - state.pitch * 70;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.roll * 0.92);
  const squash = 1 - Math.abs(state.pitch) * 0.14;
  ctx.scale(1.06, 1.06 * squash);
  ctx.lineJoin = 'round';

  // propeller blur beyond the nose (far end, small)
  if (state.throttle > 0.03) {
    ctx.save();
    ctx.globalAlpha = 0.1 + state.throttle * 0.1;
    ctx.fillStyle = '#1c2026';
    ctx.beginPath(); ctx.ellipse(0, -86, 52, 40, 0, 0, 7); ctx.fill();
    ctx.globalAlpha = 0.3; ctx.strokeStyle = '#14171c'; ctx.lineWidth = 7;
    const a0 = time * 24 % (Math.PI * 2);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.arc(0, -86, 46, a0 + i * 2.1, a0 + i * 2.1 + 0.9); ctx.stroke();
    }
    ctx.restore();
  }

  // main wing, ahead of the tail, slight dihedral, tapered tips
  const wingGrad = ctx.createLinearGradient(-215, 0, 215, 0);
  wingGrad.addColorStop(0, '#6e241f'); wingGrad.addColorStop(0.3, '#a8342c');
  wingGrad.addColorStop(0.5, '#c94a3e'); wingGrad.addColorStop(0.7, '#a8342c'); wingGrad.addColorStop(1, '#6e241f');
  ctx.fillStyle = wingGrad;
  ctx.strokeStyle = 'rgba(40,16,14,0.65)'; ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-214, -34); ctx.quadraticCurveTo(-120, -48, -40, -50);
  ctx.lineTo(40, -50); ctx.quadraticCurveTo(120, -48, 214, -34);
  ctx.lineTo(204, -16); ctx.quadraticCurveTo(110, -28, 38, -29);
  ctx.lineTo(-38, -29); ctx.quadraticCurveTo(-110, -28, -204, -16);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  // sunlit leading edge + hinge lines + ribs
  ctx.strokeStyle = 'rgba(255,220,175,0.9)'; ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-212, -33); ctx.quadraticCurveTo(-120, -47, -40, -49);
  ctx.lineTo(40, -49); ctx.quadraticCurveTo(120, -47, 212, -33); ctx.stroke();
  ctx.strokeStyle = 'rgba(70,24,20,0.55)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(-200, -22); ctx.quadraticCurveTo(-110, -33, -42, -34); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(200, -22); ctx.quadraticCurveTo(110, -33, 42, -34); ctx.stroke();
  ctx.strokeStyle = 'rgba(70,24,20,0.3)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 6; i++) {
    const x = i * 28;
    ctx.beginPath(); ctx.moveTo(-x, -46 + i); ctx.lineTo(-x, -31 + i * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, -46 + i); ctx.lineTo(x, -31 + i * 0.8); ctx.stroke();
  }
  // cream tips + rescue crosses
  ctx.fillStyle = '#f3e6c8';
  ctx.beginPath(); ctx.moveTo(-214, -34); ctx.lineTo(-176, -41); ctx.lineTo(-176, -25); ctx.lineTo(-204, -16); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(214, -34); ctx.lineTo(176, -41); ctx.lineTo(176, -25); ctx.lineTo(204, -16); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c0392b';
  for (const sx of [-1, 1]) {
    const x = sx * 194;
    ctx.fillRect(x - 2.4, -37, 4.8, 13); ctx.fillRect(x - 6.5, -32.8, 13, 4.8);
  }
  // struts down to the fuselage
  ctx.strokeStyle = '#4a382f'; ctx.lineWidth = 4.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-20, 6); ctx.lineTo(-112, -27); ctx.moveTo(20, 6); ctx.lineTo(112, -27); ctx.stroke();
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(-66, -10); ctx.lineTo(-68, -32); ctx.moveTo(66, -10); ctx.lineTo(68, -32); ctx.stroke();

  // fuselage: wide at the tail (near), tapering to the cowling (far)
  const fus = ctx.createLinearGradient(-34, 0, 34, 0);
  fus.addColorStop(0, '#b98f5c'); fus.addColorStop(0.3, '#f7ecd2');
  fus.addColorStop(0.55, '#efdcb6'); fus.addColorStop(1, '#96703f');
  ctx.fillStyle = fus;
  ctx.strokeStyle = 'rgba(80,56,34,0.55)'; ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(0, -88);
  ctx.bezierCurveTo(17, -82, 24, -58, 27, -30);
  ctx.bezierCurveTo(30, 2, 28, 34, 16, 56);
  ctx.bezierCurveTo(9, 66, -9, 66, -16, 56);
  ctx.bezierCurveTo(-28, 34, -30, 2, -27, -30);
  ctx.bezierCurveTo(-24, -58, -17, -82, 0, -88);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  // cowling + spinner at the far end
  ctx.fillStyle = '#8c2f2a';
  ctx.beginPath(); ctx.ellipse(0, -82, 15, 11, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#5e201c';
  ctx.beginPath(); ctx.ellipse(0, -86, 6, 5, 0, 0, 7); ctx.fill();
  // cabin roof and rear windows (we see the back of the cabin)
  const glass = ctx.createLinearGradient(-16, -64, 16, -34);
  glass.addColorStop(0, '#8fc0d8'); glass.addColorStop(0.5, '#2c4a63'); glass.addColorStop(1, '#142636');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(-17, -34); ctx.quadraticCurveTo(-18, -60, 0, -66);
  ctx.quadraticCurveTo(18, -60, 17, -34); ctx.quadraticCurveTo(0, -28, -17, -34);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#3a2e26'; ctx.lineWidth = 2.2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -65); ctx.lineTo(0, -31); ctx.stroke();
  ctx.fillStyle = 'rgba(220,242,252,0.7)';
  ctx.beginPath(); ctx.ellipse(-7, -54, 5.5, 8, -0.4, 0, 7); ctx.fill();
  // side windows receding forward
  ctx.fillStyle = '#24405a';
  ctx.beginPath(); ctx.ellipse(-25, -22, 4.6, 8, 0.3, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(25, -22, 4.6, 8, -0.3, 0, 7); ctx.fill();
  // cheatline converging toward the nose
  ctx.fillStyle = '#a83a32';
  ctx.beginPath();
  ctx.moveTo(-28, 2); ctx.quadraticCurveTo(0, 9, 28, 2); ctx.lineTo(27, 13);
  ctx.quadraticCurveTo(0, 20, -27, 13); ctx.closePath(); ctx.fill();
  // panel rings + cargo door on the near fuselage
  ctx.strokeStyle = 'rgba(110,80,50,0.45)'; ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.ellipse(0, 30, 26, 8, 0, 0.15, Math.PI - 0.15); ctx.stroke();
  ctx.strokeStyle = 'rgba(110,80,50,0.6)'; ctx.lineWidth = 1.4;
  ctx.strokeRect(-14, 34, 28, 19);
  ctx.fillStyle = '#7e2a25'; ctx.fillRect(-2, 41, 4, 3);
  // exhaust stubs
  ctx.fillStyle = '#4a3a32';
  ctx.fillRect(-29, 18, 7, 5); ctx.fillRect(22, 18, 7, 5);

  // gear legs, oleos, wheels with spats
  ctx.strokeStyle = '#453630'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-16, 30); ctx.lineTo(-38, 58); ctx.moveTo(16, 30); ctx.lineTo(38, 58); ctx.stroke();
  ctx.strokeStyle = '#9aa2ac'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-30, 49); ctx.lineTo(-38, 58); ctx.moveTo(30, 49); ctx.lineTo(38, 58); ctx.stroke();
  for (const sx of [-1, 1]) {
    const x = sx * 41;
    ctx.fillStyle = '#1e2126';
    ctx.beginPath(); ctx.ellipse(x, 65, 9.5, 13.5, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#c8ccd2';
    ctx.beginPath(); ctx.ellipse(x, 65, 4.2, 6.2, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#a83a32';
    ctx.beginPath(); ctx.ellipse(x, 65, 1.9, 2.9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8d5ae';
    ctx.beginPath(); ctx.ellipse(x, 55, 10.5, 6, 0, Math.PI, 0); ctx.fill();
  }

  // tailplane nearest the camera, elevator line, cream tips
  const tailGrad = ctx.createLinearGradient(-72, 0, 72, 0);
  tailGrad.addColorStop(0, '#6e241f'); tailGrad.addColorStop(0.5, '#b23c33'); tailGrad.addColorStop(1, '#6e241f');
  ctx.fillStyle = tailGrad;
  ctx.strokeStyle = 'rgba(40,16,14,0.6)'; ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-74, 52); ctx.lineTo(-32, 42); ctx.lineTo(32, 42); ctx.lineTo(74, 52);
  ctx.lineTo(64, 66); ctx.lineTo(-64, 66); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(60,20,18,0.55)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(-64, 60); ctx.lineTo(64, 60); ctx.stroke();
  ctx.fillStyle = '#f3e6c8';
  ctx.fillRect(-74, 51, 14, 12); ctx.fillRect(60, 51, 14, 12);
  // fin rising from the tail, cream flash, registration
  ctx.fillStyle = '#a83a32';
  ctx.strokeStyle = 'rgba(40,16,14,0.55)';
  ctx.beginPath();
  ctx.moveTo(-9, 58); ctx.quadraticCurveTo(-11, 12, -3, -22);
  ctx.quadraticCurveTo(2, -30, 8, -20); ctx.quadraticCurveTo(13, 14, 11, 58);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#f3e6c8';
  ctx.beginPath();
  ctx.moveTo(-3, 54); ctx.quadraticCurveTo(-4, 14, 0, -16); ctx.lineTo(5, -12);
  ctx.quadraticCurveTo(6, 18, 6, 54); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,20,18,0.6)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(8, -16); ctx.quadraticCurveTo(11, 18, 10, 56); ctx.stroke();
  ctx.save();
  ctx.translate(1.5, 34); ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#7e2a25'; ctx.font = '800 9px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.fillText('LL-07', 0, 3);
  ctx.restore();
  // tailwheel
  ctx.fillStyle = '#1e2126';
  ctx.beginPath(); ctx.ellipse(0, 72, 4.4, 6.4, 0, 0, 7); ctx.fill();

  // nav lights + strobe
  ctx.fillStyle = 'rgba(255,74,61,0.32)'; ctx.beginPath(); ctx.arc(-212, -26, 11, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(61,255,122,0.32)'; ctx.beginPath(); ctx.arc(212, -26, 11, 0, 7); ctx.fill();
  ctx.fillStyle = '#ff4a3d'; ctx.beginPath(); ctx.arc(-212, -26, 4.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#3dff7a'; ctx.beginPath(); ctx.arc(212, -26, 4.6, 0, 7); ctx.fill();
  if (Math.sin(time * 6) > 0.55) {
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath(); ctx.arc(0, -26, 14, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, -26, 5, 0, 7); ctx.fill();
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
    // v4: barely-there blur — the v3 disc read as dark circles drawn
    // on the glass and stole the view of the ring
    ctx.globalAlpha = 0.012 + state.throttle * 0.018;
    ctx.fillStyle = '#20242a';
    ctx.beginPath(); ctx.ellipse(px, py, 190, 182, 0, 0, 7); ctx.fill();
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = '#14171c'; ctx.lineWidth = 11;
    const a0 = time * 22 % (Math.PI * 2);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(px, py, 178, a0 + i * 2.1, a0 + i * 2.1 + 0.55);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(110,38,34,0.85)';
    ctx.beginPath(); ctx.ellipse(px, py, 11, 10, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,190,0.7)';
    ctx.beginPath(); ctx.ellipse(px - 3, py - 3, 4, 3, -0.5, 0, 7); ctx.fill();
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
  // v4 panel depth: a shadowed recess under the glareshield lip, side
  // cheeks falling into shade, and a warm bounce along the bottom, so
  // the instruments sit IN the airframe rather than on a flat board
  const recess = ctx.createLinearGradient(0, h * 0.72, 0, h * 0.8);
  recess.addColorStop(0, 'rgba(6,9,14,0.55)'); recess.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = recess;
  ctx.fillRect(w * 0.14, h * 0.72, w * 0.72, h * 0.08);
  const cheekL = ctx.createLinearGradient(0, 0, w * 0.16, 0);
  cheekL.addColorStop(0, 'rgba(6,9,14,0.6)'); cheekL.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = cheekL; ctx.fillRect(0, h * 0.6, w * 0.16, h * 0.4);
  const cheekR = ctx.createLinearGradient(w, 0, w * 0.84, 0);
  cheekR.addColorStop(0, 'rgba(6,9,14,0.6)'); cheekR.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = cheekR; ctx.fillRect(w * 0.84, h * 0.6, w * 0.16, h * 0.4);
  const bounce = ctx.createLinearGradient(0, h * 0.92, 0, h);
  bounce.addColorStop(0, 'rgba(255,180,120,0)'); bounce.addColorStop(1, 'rgba(255,180,120,0.1)');
  ctx.fillStyle = bounce; ctx.fillRect(0, h * 0.92, w, h * 0.08);
  // panel screws at the corners of the instrument field
  ctx.fillStyle = '#8d99a8';
  for (const [sx, sy] of [[0.155, 0.745], [0.845, 0.745], [0.155, 0.965], [0.845, 0.965]]) {
    ctx.beginPath(); ctx.arc(w * sx, h * sy, 3, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(16,20,28,0.85)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(w * sx - 2.2, h * sy); ctx.lineTo(w * sx + 2.2, h * sy); ctx.stroke();
  }

  // windshield posts with rivets — bevelled in v4: dark body, lit edge
  // toward the glass, shadow edge away from it, so they read as metal
  const post = (x0, y0, x1, y1, width) => {
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#11161f'; ctx.lineWidth = width + 3;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = '#232c39'; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = 'rgba(178,194,214,0.55)'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(x0 - width * 0.3, y0); ctx.lineTo(x1 - width * 0.3, y1); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,196,140,0.28)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x0 + width * 0.32, y0); ctx.lineTo(x1 + width * 0.32, y1); ctx.stroke();
    ctx.fillStyle = '#aeb9c6';
    for (let i = 1; i <= 6; i++) {
      const t = i / 7;
      ctx.beginPath(); ctx.arc(lerp(x0, x1, t), lerp(y0, y1, t), 2.1, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(20,26,36,0.8)';
      ctx.beginPath(); ctx.arc(lerp(x0, x1, t) + 0.8, lerp(y0, y1, t) + 0.8, 1, 0, 7); ctx.fill();
      ctx.fillStyle = '#aeb9c6';
    }
  };
  post(w * 0.045, h * 0.72, w * 0.19, -10, 27);
  post(w * 0.955, h * 0.72, w * 0.81, -10, 27);
  // twin slim posts flank the centre, pushed wider and thinner in v4:
  // the target ring is never hidden behind the frame
  post(w * 0.385, h * 0.705, w * 0.42, -10, 8);
  post(w * 0.615, h * 0.705, w * 0.58, -10, 8);
  // top frame
  ctx.fillStyle = '#1b212b';
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = '#9aa6b4';
  for (let x = 26; x < w; x += 52) { ctx.beginPath(); ctx.arc(x, 8, 2, 0, 7); ctx.fill(); }

  // glass (v4): no translucent rectangles. Only hairline reflections
  // hugging the posts and a faint diagonal streak that follows the
  // pane angle, so the centre — and the target ring — stays clear.
  ctx.save();
  ctx.lineCap = 'round';
  const streak = (x0, y0, x1, y1, width, alpha) => {
    ctx.strokeStyle = `rgba(234,244,255,${alpha})`;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  };
  streak(w * 0.225, h * 0.06, w * 0.17, h * 0.52, 5, 0.13);
  streak(w * 0.245, h * 0.06, w * 0.2, h * 0.4, 2.2, 0.1);
  streak(w * 0.775, h * 0.06, w * 0.83, h * 0.52, 5, 0.11);
  streak(w * 0.755, h * 0.06, w * 0.8, h * 0.4, 2.2, 0.09);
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
  // soft shadow the wheel casts on the panel behind it
  ctx.strokeStyle = 'rgba(5,8,12,0.45)'; ctx.lineWidth = 15;
  ctx.beginPath(); ctx.arc(5, 9, 62, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
  ctx.strokeStyle = '#171c24'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.arc(0, 0, 62, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
  ctx.strokeStyle = 'rgba(190,206,226,0.55)'; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.arc(0, 0, 68, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,196,140,0.3)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(0, 0, 56, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
  const hubGrad = ctx.createLinearGradient(0, -16, 0, 18);
  hubGrad.addColorStop(0, '#39434f'); hubGrad.addColorStop(0.45, '#232a35'); hubGrad.addColorStop(1, '#141a22');
  ctx.fillStyle = hubGrad;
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
  ctx.fillStyle = 'rgba(5,8,12,0.45)';
  ctx.beginPath(); ctx.roundRect(qx - 47, qy - 80, 104, 128, 12); ctx.fill();
  const quadGrad = ctx.createLinearGradient(qx - 52, qy - 88, qx + 52, qy + 40);
  quadGrad.addColorStop(0, '#2c3542'); quadGrad.addColorStop(0.5, '#1d242f'); quadGrad.addColorStop(1, '#121822');
  ctx.fillStyle = quadGrad;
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

  ctx.restore();
}

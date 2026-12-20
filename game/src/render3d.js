// render3d.js — LAST LIGHT's valley renderer (v6 visual polish).
// Intentionally designed low-poly, not attempted photorealism: warm
// last-light against dark storm cloud is the game's visual signature.
// v6 answers the v5 review: clouds are one continuous shaded mass
// (gradient puffs fused by a shared underlay, no soap-bubble circle
// boundaries), and the ground families are pulled decisively apart —
// saturated forest green, warm orange-brown rock, blue-white snow,
// blue river — with near / mid / far saturation and brightness steps
// so the valley gains aerial depth. Seamless two-ring terrain,
// strata rock, snowfields, 3D villages with lit windows, and a rear
// three-quarter rescue aeroplane whose direction reads at a glance.
// No library, no assets: the world you see is the world you hit.

import { terrainHeight, valleyCentre, riverCentre, riverHalfWidth, villageHouses, runwayEnds, hash2, pineAt } from './world.js';
import { VILLAGES } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function skyPalette(t) {
  // v5: the warm/cold split is the picture. Sunset stops burn hotter
  // and lower (deep orange against indigo), while the late stop falls
  // to cold blue-grey so storm air reads cold even before the wall.
  const stops = [
    { t: 0.0, top: '#182a56', mid: '#7d86b4', low: '#ffb066', sun: '#ffe3ae', fog: '#d8ae8c' },
    { t: 0.35, top: '#1f5fae', mid: '#8fc6e8', low: '#f2f0d2', sun: '#fff6d8', fog: '#bfd6dd' },
    { t: 0.62, top: '#223e7e', mid: '#8b9cc4', low: '#ff9e42', sun: '#ffc478', fog: '#d8ac84' },
    { t: 0.85, top: '#101736', mid: '#4c3a62', low: '#ff6a2c', sun: '#ff9a4e', fog: '#8f6058' },
    { t: 1.0, top: '#060d22', mid: '#1b2746', low: '#4c3450', sun: '#e8e4d8', fog: '#3a4058' },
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
  const strata = 0.88 + 0.24 * Math.sin(height * 0.055 + hash2(Math.floor(x / 500), Math.floor(z / 500)) * 3);
  let c;
  // v5: pull the four ground families apart so each reads at a glance
  // even shrunk — snow blue-white, rock warm grey-brown with strong
  // strata, forest deep saturated green, meadow yellow-green. v4's
  // families sat too close and merged into one khaki wash.
  const snowLine = 1120 + hash2(Math.floor(x / 300), Math.floor(z / 300)) * 280;
  // v6: decisive family separation. v5 still read brown/grey overall
  // because rock covered too much slope and forest sat desaturated.
  // Forest now wins on gentler slopes at every height, rock is warm
  // orange-brown, snow is blue-white, meadow is yellow-green.
  if (height > snowLine && slope < 1.05) c = [232, 242, 255];
  else if (height > snowLine - 170 && slope < 0.6) c = [196, 218, 248]; // snow patches
  else if (slope > 1.18) c = [168 * strata, 112 * strata, 74 * strata]; // warm rock
  else if (height > 1000) c = slope > 0.72 ? [178 * strata, 132 * strata, 92 * strata] : [52, 110, 58];
  else if (height > 640) c = slope > 0.85 ? [152 * strata, 112 * strata, 70 * strata] : [18, 96, 42];
  else if (height > 300) c = slope > 0.95 ? [140, 108, 66] : [14, 88, 36];
  else if (height > 150) c = [30, 118, 44];
  else c = [72, 156, 58];
  if (height < 150 && Math.abs(x - riverCentre(z)) < 300) c = [168, 172, 82]; // meadow banks
  // Altitude tint kept gentle in v6 so it cools snow without greying
  // the forest and rock families back together.
  const cool = clamp((height - 700) / 1100, 0, 0.3);
  c = [c[0] * (1 - cool * 0.45), c[1] * (1 - cool * 0.12), c[2] * (1 + cool * 0.6)];
  const warm = timeOfDay > 0.6 ? 1.18 : timeOfDay < 0.2 ? 1.08 : 1.0;
  // Wider light range — sunlit faces glow, shadow faces fall deep,
  // but the floor is lifted a touch so shadow forest stays green,
  // not black.
  const s = clamp(0.38 + sunDot * 1.22, 0.3, 1.52) * (0.9 + grain);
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
    const R = lowSun ? 500 : 300;
    const g = ctx.createRadialGradient(sunP.x, sunP.y, 4, sunP.x, sunP.y, R);
    g.addColorStop(0, pal.sun); g.addColorStop(0.12, 'rgba(255,176,102,0.72)');
    g.addColorStop(0.42, 'rgba(255,128,66,0.3)'); g.addColorStop(1, 'rgba(255,116,56,0)');
    ctx.globalAlpha = 0.97; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sunP.x, sunP.y, R, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = pal.sun; ctx.beginPath(); ctx.arc(sunP.x, sunP.y, lowSun ? 31 : 23, 0, 7); ctx.fill();
    // Warm haze pooled around the sun as a soft ellipse, never a
    // full-width rectangular band across the frame (v5).
    if (lowSun) {
      ctx.save();
      ctx.translate(sunP.x, sunP.y); ctx.scale(1, 0.16);
      const hg = ctx.createRadialGradient(0, 0, 8, 0, 0, w * 0.55);
      hg.addColorStop(0, 'rgba(255,164,92,0.3)'); hg.addColorStop(1, 'rgba(255,164,92,0)');
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.arc(0, 0, w * 0.55, 0, 7); ctx.fill();
      ctx.restore();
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

  // --- v5 colour grade: cold storm air eats in from the wall side
  // while the sunset side stays warm. The gradient is anchored on the
  // wall's actual screen position, so turning toward the storm fills
  // the frame with cold and turning away restores the last light.
  {
    const wallP = cam.project(storm.wallX, state.alt, state.z);
    const cold = clamp(0.1 + mission.storm * 0.22 + storm.exposure * 0.3, 0, 0.52);
    if (wallP && cold > 0.12) {
      const fromLeft = wallP.x < w / 2;
      const cg = ctx.createLinearGradient(fromLeft ? 0 : w, 0, fromLeft ? w : 0, 0);
      cg.addColorStop(0, `rgba(38,52,86,${cold})`);
      cg.addColorStop(0.55, `rgba(44,56,88,${cold * 0.35})`);
      cg.addColorStop(1, 'rgba(44,56,88,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h); ctx.lineTo(0, h);
      ctx.closePath(); ctx.fill();
    }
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
    // v6 aerial depth: near ground keeps full saturation and contrast,
    // mid ground cools and softens, far ground pales toward the fog.
    // The step is continuous with depth so no band edge ever shows.
    const depthT = clamp((q.depth - 700) / 5200, 0, 1);
    const grey = (base[0] + base[1] + base[2]) / 3;
    const satKeep = 1 - depthT * 0.42;
    const depthBase = base.map((v, i) => {
      const desat = grey + (v - grey) * satKeep;
      const coolShift = i === 2 ? depthT * 26 : i === 0 ? -depthT * 14 : depthT * 4;
      return clamp(Math.round(desat * (1 - depthT * 0.1) + coolShift), 0, 255);
    });
    const tri = (a, b, c, shadeF) => {
      ctx.fillStyle = fogMix(depthBase.map((v) => clamp(Math.round(v * shadeF), 0, 255)), pal.fog, fogF);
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
  // v5: a meandering water surface, not a straight cyan ribbon. The
  // centre line bends inside the valley (riverCentre), the width
  // breathes between pools and riffles, pale gravel banks sit under
  // the water edge, the deep channel runs darker than the shallows,
  // and a broken sun-glint thread wanders off-centre. Short segments
  // keep the bends smooth; painter order far-to-near.
  ctx.save();
  const STEP = 120;
  const segs = [];
  for (let dz = -2600; dz < 7000; dz += STEP) {
    segs.push(Math.floor((state.z + dz) / STEP) * STEP);
  }
  segs.sort((a, b) => Math.abs(b - state.z) - Math.abs(a - state.z));
  const bank = (z, extra, y) => {
    const cx = riverCentre(z);
    const hw = riverHalfWidth(z) + extra;
    // bank points follow the bend direction so the ribbon never kinks
    const slope = (riverCentre(z + 60) - riverCentre(z - 60)) / 120;
    const inv = 1 / Math.hypot(1, slope);
    return {
      y,
      left: cam.project(cx - hw * inv, y, z + hw * slope * inv),
      right: cam.project(cx + hw * inv, y, z - hw * slope * inv),
      mid: cam.project(cx, y, z),
    };
  };
  for (const z of segs) {
    const y0 = terrainHeight(valleyCentre(z), z) + 2.5;
    const y1 = terrainHeight(valleyCentre(z + STEP), z + STEP) + 2.5;
    const a = bank(z, 16, y0), b = bank(z + STEP, 16, y1);
    if (a.y > 280 || b.y > 280) continue;
    if (!a.left || !a.right || !b.left || !b.right) continue;
    // gravel bank underlay, wider than the water
    ctx.fillStyle = 'rgba(172,158,118,0.85)';
    ctx.beginPath();
    ctx.moveTo(a.left.x, a.left.y); ctx.lineTo(a.right.x, a.right.y);
    ctx.lineTo(b.right.x, b.right.y); ctx.lineTo(b.left.x, b.left.y);
    ctx.closePath(); ctx.fill();
    const wa = bank(z, 0, y0), wb = bank(z + STEP, 0, y1);
    if (!wa.left || !wa.right || !wb.left || !wb.right) continue;
    const glint = 0.5 + 0.5 * Math.sin(time * 1.6 + z * 0.018);
    // shallows: pale teal; the colour deepens toward the channel
    ctx.fillStyle = `rgba(${38 + glint * 40},${128 + glint * 48},${196 + glint * 42},0.95)`;
    ctx.beginPath();
    ctx.moveTo(wa.left.x, wa.left.y); ctx.lineTo(wa.right.x, wa.right.y);
    ctx.lineTo(wb.right.x, wb.right.y); ctx.lineTo(wb.left.x, wb.left.y);
    ctx.closePath(); ctx.fill();
    // deep channel: a narrower, darker thread along the bend's
    // outside, offset from centre so the surface has structure
    const bend = clamp((riverCentre(z + 240) - riverCentre(z - 240)) / 480, -1, 1);
    const off = bend * riverHalfWidth(z) * 0.38;
    const ca = bank(z, -riverHalfWidth(z) * 0.45, y0), cb = bank(z + STEP, -riverHalfWidth(z + STEP) * 0.45, y1);
    if (ca.left && ca.right && cb.left && cb.right && ca.mid && cb.mid) {
      const shx = (ca.right.x - ca.left.x) * (off / Math.max(1, riverHalfWidth(z) * 2));
      const shy = (ca.right.y - ca.left.y) * (off / Math.max(1, riverHalfWidth(z) * 2));
      ctx.fillStyle = 'rgba(24,84,110,0.55)';
      ctx.beginPath();
      ctx.moveTo(ca.left.x + shx, ca.left.y + shy); ctx.lineTo(ca.right.x + shx, ca.right.y + shy);
      ctx.lineTo(cb.right.x + shx, cb.right.y + shy); ctx.lineTo(cb.left.x + shx, cb.left.y + shy);
      ctx.closePath(); ctx.fill();
    }
    // broken glint dashes on the surface, drifting with time
    if (wa.mid && wb.mid && hash2(Math.floor(z / STEP), 77) > 0.42) {
      const gx = lerp(wa.mid.x, wb.mid.x, 0.5) + Math.sin(z * 0.01 + time * 0.7) * 6 * wa.mid.scale;
      const gy = lerp(wa.mid.y, wb.mid.y, 0.5);
      const gl = clamp(26 * wa.mid.scale, 2, 30);
      ctx.strokeStyle = `rgba(255,226,178,${0.24 + glint * 0.4})`;
      ctx.lineWidth = clamp(2.4 * wa.mid.scale, 0.8, 3.2);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gx - gl * 0.5, gy);
      ctx.lineTo(gx + gl * 0.5, gy - gl * 0.08);
      ctx.stroke();
    }
    // occasional pale sandbar breaking the surface at a bend
    if (wa.mid && hash2(Math.floor(z / STEP), 78) > 0.86) {
      const s = clamp(20 * wa.mid.scale, 2, 34);
      ctx.fillStyle = 'rgba(196,178,132,0.9)';
      ctx.beginPath();
      ctx.ellipse(wa.mid.x + s * 0.4, wa.mid.y, s, s * 0.3, 0.2, 0, 7);
      ctx.fill();
    }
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
    // v5: colder and darker than v4 — blue-black storm air set
    // against the warm sunset, with soft billow puffs along the top
    // edge so the wall boils instead of ending in a drawn line.
    const grad = ctx.createLinearGradient(0, topY, 0, baseY);
    grad.addColorStop(0, 'rgba(13,18,36,0.86)');
    grad.addColorStop(0.5, 'rgba(24,32,56,0.72)');
    grad.addColorStop(1, 'rgba(42,52,78,0.42)');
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
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i].top;
      const r = clamp(620 * p.scale, 26, 190);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = `rgba(22,30,54,${0.34 - k * 0.09})`;
        ctx.beginPath();
        ctx.ellipse(p.x + (hash2(i, k + 4) - 0.5) * r, p.y - k * r * 0.16,
          r * (1 - k * 0.22), r * 0.42 * (1 - k * 0.18), 0, 0, 7);
        ctx.fill();
      }
      // cold rim light on the billow tops, never warm: storm light
      ctx.fillStyle = 'rgba(168,186,220,0.16)';
      ctx.beginPath();
      ctx.ellipse(p.x - r * 0.2, p.y - r * 0.3, r * 0.55, r * 0.2, -0.15, 0, 7);
      ctx.fill();
    }
    // Rain shafts: slanted, tapered veils whose side edges dissolve
    // (horizontal alpha gradient) — no translucent rectangles (v5).
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const wid = clamp(900 * p.base.scale, 24, 170);
      const topShaft = (p.base.y + p.top.y) / 2;
      const lean = wid * 0.34;
      const sg = ctx.createLinearGradient(p.base.x - wid * 0.5, 0, p.base.x + wid * 0.5, 0);
      sg.addColorStop(0, 'rgba(150,168,200,0)');
      sg.addColorStop(0.5, 'rgba(150,168,200,0.16)');
      sg.addColorStop(1, 'rgba(150,168,200,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(p.base.x - wid * 0.34 + lean, topShaft);
      ctx.lineTo(p.base.x + wid * 0.34 + lean, topShaft);
      ctx.lineTo(p.base.x + wid * 0.5, p.base.y);
      ctx.lineTo(p.base.x - wid * 0.5, p.base.y);
      ctx.closePath(); ctx.fill();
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
  // v5: clouds are built the way clouds look — a cluster of soft,
  // overlapping puffs. v4 drew one filled silhouette with a straight
  // base and a dark belly ellipse, which read as flat-bottomed black
  // rocks floating over the valley. Here the silhouette itself is
  // the union of puffs: billowing top, scalloped irregular base with
  // hanging wisps, gentle internal shading, and warm sunset light
  // transmitted through the upper puffs at dusk. Storm cells stay
  // tall, cold and dark; fair domes stay bright and warm.
  const puff = (x, y, rx, ry, rgb, alpha) => {
    // v6: one radial-gradient ellipse per puff. v5's nested hard-edged
    // ellipses left every puff's circular boundary visible, so clouds
    // read as a cluster of translucent soap bubbles. A gradient that
    // reaches zero alpha at the rim has no boundary to see; overlapping
    // puffs fuse into a single shaded mass.
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, Math.max(0.12, ry / Math.max(1, rx)));
    const g = ctx.createRadialGradient(0, -rx * 0.18, rx * 0.08, 0, 0, rx);
    g.addColorStop(0, `rgba(${rgb},${(alpha * 0.92).toFixed(3)})`);
    g.addColorStop(0.55, `rgba(${rgb},${(alpha * 0.62).toFixed(3)})`);
    g.addColorStop(0.85, `rgba(${rgb},${(alpha * 0.24).toFixed(3)})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, 7);
    ctx.fill();
    ctx.restore();
  };
  const cells = [];
  for (let i = 0; i < 22; i++) {
    const kind = hash2(i, 24);
    const isCell = stormy ? kind < 0.55 : kind < 0.22;
    const isStreak = !isCell && kind > 0.78;
    const cx = (hash2(i, 21) - 0.5) * 13000 + state.x * 0.92 + Math.sin(time * 0.01 + i) * 70;
    const cz = state.z + hash2(i, 22) * 10500 - 1600;
    const alt = isCell ? 2050 + hash2(i, 23) * 800 : isStreak ? 2550 + hash2(i, 23) * 600 : 1900 + hash2(i, 23) * 900;
    const p = cam.project(cx, alt, cz);
    if (!p || p.x < -520 || p.x > cam.w + 520) continue;
    cells.push({ i, p, isCell, isStreak });
  }
  cells.sort((a, b) => b.p.depth - a.p.depth);
  for (const { i, p, isCell, isStreak } of cells) {
    const s = clamp((isCell ? 285 : 258) * p.scale, 10, isCell ? 290 : 272);
    const tall = isCell ? 1.5 : isStreak ? 0.3 : 1.05;
    const wide = isStreak ? 3.4 : isCell ? 2.15 : 2.3;
    const fade = clamp(1.18 - p.depth / 9500, 0.5, 1);
    // palette: [lit top, mid body, shaded base, deep shade, rim light]
    const pal = isCell
      ? (dusk ? ['204,162,154', '132,108,132', '78,72,104', '48,46,76', '255,192,130']
              : ['176,182,204', '118,124,152', '72,78,106', '46,52,78', '214,226,248'])
      : stormy ? ['134,140,164', '96,102,128', '62,68,94', '42,48,72', '190,204,232']
      : dusk ? ['255,218,172', '238,170,148', '164,116,134', '118,86,112', '255,234,186']
      : ['255,254,248', '230,240,250', '182,200,222', '152,176,204', '255,255,252'];
    const alpha = (isStreak ? 0.5 : isCell ? 0.95 : 0.9) * fade;
    // v6 shared underlay: one broad soft mass beneath all rows fuses
    // the puffs into a single cloud body before detail is added.
    puff(p.x, p.y - s * tall * 0.14, s * wide * 0.62, s * tall * 0.52, pal[1], alpha * 0.85);
    puff(p.x, p.y + s * 0.08, s * wide * 0.58, s * 0.34, pal[2], alpha * 0.8);
    const topPuffs = [];
    // base row: the scalloped underside. Each puff hangs to its own
    // depth, so the bottom edge is a row of soft lobes, never a line.
    const baseN = isStreak ? 5 : 7;
    for (let j = 0; j < baseN; j++) {
      const t = baseN === 1 ? 0.5 : j / (baseN - 1);
      const edge = 1 - Math.abs(t - 0.5) * 0.85;
      const rx = s * (0.3 + hash2(i * 17 + j, 6) * 0.17) * (0.55 + edge * 0.55);
      const hang = (hash2(i * 19 + j, 7) - 0.35) * s * 0.17;
      puff(p.x + (t - 0.5) * s * wide, p.y + s * 0.1 + hang, rx, rx * (isStreak ? 0.34 : 0.54),
        pal[2], alpha);
    }
    // mid row: the body, rising toward the middle
    const midN = isStreak ? 4 : 6;
    for (let j = 0; j < midN; j++) {
      const t = j / (midN - 1);
      const dome = Math.sin(t * Math.PI) * s * tall * 0.3 * (0.78 + hash2(i * 23 + j, 8) * 0.5);
      const rx = s * (0.32 + hash2(i * 29 + j, 9) * 0.16);
      puff(p.x + (t - 0.5) * s * wide * 0.88, p.y - s * tall * 0.16 - dome,
        rx, rx * (isStreak ? 0.36 : 0.6), pal[1], alpha);
    }
    // top row: billowing crowns, each at its own height
    const topN = isStreak ? 3 : isCell ? 5 : 4;
    for (let j = 0; j < topN; j++) {
      const t = topN === 1 ? 0.5 : j / (topN - 1);
      const dome = Math.sin((0.15 + t * 0.7) * Math.PI) * s * tall * 0.42
        * (0.72 + hash2(i * 31 + j, 10) * 0.62);
      const rx = s * (0.27 + hash2(i * 37 + j, 11) * 0.15);
      const x = p.x + (t - 0.5) * s * wide * 0.66;
      const y = p.y - s * tall * 0.3 - dome;
      puff(x, y, rx, rx * (isStreak ? 0.4 : 0.66), pal[0], alpha);
      topPuffs.push([x, y, rx]);
    }
    // gentle internal shade low in the body — soft, never a black belly
    if (!isStreak && s > 52) {
      for (let j = 0; j < 3; j++) {
        const t = 0.25 + j * 0.25;
        puff(p.x + (t - 0.5) * s * wide * 0.8,
          p.y + s * (0.02 + hash2(i * 41 + j, 12) * 0.1),
          s * 0.34, s * 0.17, pal[3], alpha * 0.34);
      }
      // hanging wisps below the base, dissolving downward
      for (let j = 0; j < 3; j++) {
        const t = 0.2 + hash2(i * 43 + j, 13) * 0.6;
        puff(p.x + (t - 0.5) * s * wide,
          p.y + s * (0.3 + hash2(i * 47 + j, 14) * 0.22),
          s * (0.2 + hash2(i * 53 + j, 15) * 0.14), s * 0.09, pal[2], alpha * 0.3);
      }
    }
    // sunset transmitted through the crowns: warm light pooled on the
    // sunward upper puffs, strongest where dark cell meets last light
    for (const [x, y, rx] of topPuffs) {
      puff(x - rx * 0.3, y - rx * 0.34, rx * 0.78, rx * 0.42, pal[4],
        alpha * (dusk ? (isCell ? 0.5 : 0.42) : 0.3));
    }
    // storm cells trail a rain veil: slanted soft shafts, no rectangle
    if (isCell && s > 44) {
      for (let k = -1; k <= 1; k++) {
        const vx = p.x + k * s * 0.42;
        const vg = ctx.createLinearGradient(vx - s * 0.3, 0, vx + s * 0.3, 0);
        vg.addColorStop(0, 'rgba(148,164,196,0)');
        vg.addColorStop(0.5, `rgba(148,164,196,${0.17 * fade})`);
        vg.addColorStop(1, 'rgba(148,164,196,0)');
        ctx.fillStyle = vg;
        ctx.beginPath();
        ctx.moveTo(vx - s * 0.2 + s * 0.16, p.y + s * 0.22);
        ctx.lineTo(vx + s * 0.2 + s * 0.16, p.y + s * 0.22);
        ctx.lineTo(vx + s * 0.3, p.y + s * 1.05);
        ctx.lineTo(vx - s * 0.3, p.y + s * 1.05);
        ctx.closePath(); ctx.fill();
      }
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

  // propeller blur + spinner hint
  if (state.throttle > 0.04) {
    const px = w / 2, py = h * 0.54;
    ctx.save();
    // v5: no filled blur disc at all — only three faint blade arcs.
    // A translucent filled shape in the centre of the glass, however
    // faint, reads as a smudge drawn on the screen.
    ctx.globalAlpha = 0.045;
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
  // Panel depth without translucent rectangles (v5): every shading
  // wash is clipped to the panel's own polygon, so no rectangular
  // edge can ever appear in the view. A shadowed recess under the
  // glareshield lip, side cheeks falling into shade, and a warm
  // bounce along the bottom make the instruments sit IN the airframe.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, h); ctx.lineTo(0, h * 0.6); ctx.lineTo(w * 0.15, h * 0.705);
  ctx.lineTo(w * 0.85, h * 0.705); ctx.lineTo(w, h * 0.6); ctx.lineTo(w, h);
  ctx.closePath(); ctx.clip();
  const recess = ctx.createLinearGradient(0, h * 0.72, 0, h * 0.82);
  recess.addColorStop(0, 'rgba(6,9,14,0.5)'); recess.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = recess;
  ctx.beginPath();
  ctx.moveTo(w * 0.1, h * 0.7); ctx.lineTo(w * 0.9, h * 0.7);
  ctx.lineTo(w * 0.94, h * 0.84); ctx.lineTo(w * 0.06, h * 0.84);
  ctx.closePath(); ctx.fill();
  const cheekL = ctx.createLinearGradient(0, 0, w * 0.18, 0);
  cheekL.addColorStop(0, 'rgba(6,9,14,0.55)'); cheekL.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = cheekL;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.58); ctx.lineTo(w * 0.18, h * 0.7);
  ctx.lineTo(w * 0.18, h); ctx.lineTo(0, h);
  ctx.closePath(); ctx.fill();
  const cheekR = ctx.createLinearGradient(w, 0, w * 0.82, 0);
  cheekR.addColorStop(0, 'rgba(6,9,14,0.55)'); cheekR.addColorStop(1, 'rgba(6,9,14,0)');
  ctx.fillStyle = cheekR;
  ctx.beginPath();
  ctx.moveTo(w, h * 0.58); ctx.lineTo(w * 0.82, h * 0.7);
  ctx.lineTo(w * 0.82, h); ctx.lineTo(w, h);
  ctx.closePath(); ctx.fill();
  const bounce = ctx.createRadialGradient(w / 2, h * 1.04, 10, w / 2, h * 1.04, w * 0.55);
  bounce.addColorStop(0, 'rgba(255,180,120,0.13)'); bounce.addColorStop(1, 'rgba(255,180,120,0)');
  ctx.fillStyle = bounce;
  ctx.beginPath(); ctx.arc(w / 2, h * 1.04, w * 0.55, 0, 7); ctx.fill();
  ctx.restore();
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

  // Glass (v5): nothing drawn on it at all. No translucent
  // rectangles, no reflection streaks, no tint panes — the posts and
  // glareshield frame the view and the centre stays completely clear
  // for the target ring. The frame alone sells the cockpit.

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

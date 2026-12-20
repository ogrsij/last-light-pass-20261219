// world.js — the valley: a deterministic heightfield of ridges and a
// winding river floor, with villages flattened into its shoulders.
// One analytic height function drives rendering, collision and landing,
// so what the pilot sees is exactly what the aeroplane can hit.

import { VILLAGES } from './missions.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The river valley snakes north; its centre line is a sum of sines.
export function valleyCentre(z) {
  return Math.sin(z * 0.00021) * 1500 + Math.sin(z * 0.00053 + 1.7) * 650;
}

// v5: the river itself meanders inside the valley floor on a shorter
// wavelength than the valley, so the water reads as a winding river
// with bends and oxbow-like curves, never a straight ribbon laid down
// the middle. Renderer and charts share this one centre line.
export function riverCentre(z) {
  return valleyCentre(z)
    + Math.sin(z * 0.0016 + 0.6) * 210
    + Math.sin(z * 0.0041 + 2.1) * 74;
}

// River half-width breathes along its length: pools widen, riffles
// narrow, so the water surface never has a constant engineered width.
export function riverHalfWidth(z) {
  return 30 + 17 * (0.5 + 0.5 * Math.sin(z * 0.0011 + 1.2))
    + 7 * Math.sin(z * 0.0053);
}

function ridgeNoise(x, z) {
  // Layered ridged noise, cheap and fully deterministic.
  let h = 0, amp = 1, fx = 0.00045, fz = 0.00038;
  for (let i = 0; i < 4; i++) {
    const n = Math.sin(x * fx + Math.sin(z * fz * 1.3) * 2.1) * Math.cos(z * fz - Math.sin(x * fx * 0.7) * 1.6);
    h += (1 - Math.abs(n)) * amp;
    amp *= 0.52; fx *= 2.13; fz *= 1.97;
  }
  return h / 1.95;
}

export function terrainHeight(x, z) {
  const dValley = Math.abs(x - valleyCentre(z));
  const wall = smooth(900, 4200, dValley);              // 0 on the floor, 1 on the walls
  let h = 40 + wall * wall * 880 + ridgeNoise(x, z) * (170 + wall * 720);
  h += smooth(6000, 15000, Math.abs(x)) * 520;           // the far ranges rise
  h += smooth(15000, 19000, z) * 500 + smooth(-1500, -5000, z) * 500;
  // Flatten a shelf for every village and its strip, with a graded
  // approach/departure corridor along the runway axis: a beginner who
  // rotates and climbs straight ahead must not meet a mountainside
  // (v3 playability fix — Emberfall's climb-out rose 640 m in 1.5 km).
  for (const v of VILLAGES) {
    const dx = x - v.x, dz = z - v.z;
    const d = Math.hypot(dx, dz);
    if (d < 950) {
      const shelf = villageShelf(v);
      h = h * smooth(420, 950, d) + shelf * (1 - smooth(420, 950, d));
    }
    const rx = Math.sin(v.runway), rz = Math.cos(v.runway);
    const along = dx * rx + dz * rz;
    const lateral = Math.abs(dx * rz - dz * rx);
    if (Math.abs(along) < 2300 && lateral < 900) {
      const shelf = villageShelf(v);
      // corridor floor rises gently away from the strip (max +150 m)
      const floor = shelf + smooth(500, 2300, Math.abs(along)) * 150;
      const blend = (1 - smooth(300, 900, lateral)) * (1 - smooth(1700, 2300, Math.abs(along)));
      if (h > floor) h = h * (1 - blend) + floor * blend;
    }
  }
  return h;
}

const shelfCache = new Map();
export function villageShelf(v) {
  if (!shelfCache.has(v.id)) {
    // Sample the raw valley height at the village, rounded to a shelf.
    const dValley = Math.abs(v.x - valleyCentre(v.z));
    const wall = smooth(900, 4200, dValley);
    const raw = 40 + wall * wall * 880 + ridgeNoise(v.x, v.z) * (170 + wall * 720);
    shelfCache.set(v.id, Math.round(raw / 10) * 10);
  }
  return shelfCache.get(v.id);
}

// Runway geometry: a strip centred on the village, aligned to v.runway.
export function runwayEnds(v) {
  const len = 620, dx = Math.sin(v.runway) * len / 2, dz = Math.cos(v.runway) * len / 2;
  return { ax: v.x - dx, az: v.z - dz, bx: v.x + dx, bz: v.z + dz, width: 46 };
}

// Distance from a point to the runway centre line, and along-track position.
export function runwayFrame(v, x, z) {
  const { ax, az, bx, bz } = runwayEnds(v);
  const ex = bx - ax, ez = bz - az;
  const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), -0.4, 1.4);
  const px = ax + ex * t, pz = az + ez * t;
  return { along: t, lateral: Math.hypot(x - px, z - pz), onStrip: t >= 0 && t <= 1 };
}

// Deterministic scatter: houses, pines and rocks from a seeded hash, so
// every visit to a village finds the same rooftops.
export function hash2(a, b) {
  let h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

export function villageHouses(v) {
  const out = [];
  for (let i = 0; i < v.houses; i++) {
    const a = hash2(i, v.x) * Math.PI * 2;
    const r = 120 + hash2(i, v.z) * 300;
    const x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r;
    if (runwayFrame(v, x, z).lateral < 70) continue;
    out.push({ x, z, w: 16 + hash2(i, 7) * 14, h: 10 + hash2(i, 11) * 9, rot: hash2(i, 13) * Math.PI });
  }
  return out;
}

export function pineAt(gx, gz) {
  // Pines grow on the lower slopes only; returns a tree or null.
  const x = gx * 90 + hash2(gx, gz) * 60, z = gz * 90 + hash2(gz, gx) * 60;
  const h = terrainHeight(x, z);
  if (h < 90 || h > 1050 || hash2(gx * 3, gz * 5) < 0.3) return null;
  for (const v of VILLAGES) if (Math.hypot(x - v.x, z - v.z) < 330) return null;
  return { x, z, h, s: 9 + hash2(gx, gz * 2) * 9 };
}

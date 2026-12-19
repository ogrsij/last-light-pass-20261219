// stormFront.js — weather as a system, not a backdrop.
// The storm wall advances across the valley during a sortie. It raises
// the wind, thickens turbulence near its face, and eventually closes
// the short canyon route, forcing the long way round on whatever fuel
// remains. Route planning and fuel prediction read the same numbers
// the flight model flies in, so the briefing never lies.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function windVector(mission, stormT) {
  const strength = mission.wind * (0.75 + stormT * 0.9);
  const from = mission.windFrom * Math.PI / 180;
  return {
    x: -Math.sin(from) * strength,
    z: -Math.cos(from) * strength,
    strength, fromDeg: mission.windFrom,
  };
}

// stormT runs 0..1 across the sortie; the wall sits west of the valley
// and eats eastward. Returns where the wall is and how bad it feels here.
export function stormState(mission, elapsed, x, z) {
  const stormT = clamp(mission.storm * 0.45 + elapsed / 900, 0, 1);
  const wallX = -5200 + stormT * 7600;
  const distToWall = x - wallX;
  const exposure = clamp(1 - distToWall / 5200, 0, 1);
  return {
    stormT, wallX, exposure,
    turbulence: exposure * exposure * (0.25 + mission.storm),
    canyonClosed: stormT > 0.72,
    visibility: clamp(1 - exposure * 0.75, 0.18, 1),
  };
}

// Two ways north, priced honestly (v2 review fix: the two routes used
// to quote the same fuel). The canyon is short and low but rough: you
// fly it faster, lower, and burn extra in turbulence and climb-outs.
// The ridge detour is a third longer and climbs high, so it costs
// clearly more fuel and minutes — what it buys is calm air, a glide
// home, and a route the storm cannot close. Wind along each route and
// the long-range tanks both move the numbers.
export function planRoutes(from, to, mission, fuelNow, upgrades = {}) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const direct = Math.hypot(dx, dz);
  const wind = windVector(mission, mission.storm * 0.45);
  const alongWind = (wind.x * dx + wind.z * dz) / Math.max(1, direct); // + tailwind
  const tankMul = upgrades.tanks ? 0.82 : 1;
  const mk = (id, name, distMul, rough, climb, cruise, note) => {
    const dist = direct * distMul;
    const groundSpeed = Math.max(26, cruise + alongWind * (id === 'canyon' ? 0.55 : 0.9));
    const seconds = dist / groundSpeed;
    const burnPerSec = (0.082 + rough * 0.026 + climb) * tankMul;
    const fuelNeed = seconds * burnPerSec;
    return {
      id, name, dist, minutes: seconds / 60, fuelNeed, rough, note,
      margin: fuelNow - fuelNeed,
      verdict: fuelNow - fuelNeed > 14 ? 'COMFORTABLE' : fuelNow - fuelNeed > 0 ? 'TIGHT' : 'NOT ENOUGH FUEL',
    };
  };
  return [
    mk('canyon', 'Canyon Route', 1.04, 0.9, 0.004, 48,
      'Short & low: less fuel, less time. Crosswinds, turbulence, little room to glide — and the storm can close it.'),
    mk('ridge', 'Ridge Detour', 1.38, 0.25, 0.03, 44,
      'Long & high: more fuel, more minutes. Calmer air, a glide to the valley floor, and the storm cannot close it.'),
  ];
}

// Live arrival prediction shown on the HUD. Reads the real wind along
// the track to the destination, the remaining route distance (via the
// next ring when there is one), throttle, engine damage and the tank
// upgrade — the same burn the flight model applies.
export function fuelPrediction(state, target, opts = {}) {
  const dx = target.x - state.x, dz = target.z - state.z;
  const direct = Math.hypot(dx, dz);
  const dist = opts.routeDist != null ? Math.max(direct, opts.routeDist) : direct;
  const wind = opts.wind || { x: 0, z: 0 };
  const alongWind = direct > 1 ? (wind.x * dx + wind.z * dz) / direct : 0;
  const cruise = Math.max(30, state.speed);
  const groundSpeed = Math.max(14, cruise + alongWind);
  const seconds = dist / groundSpeed;
  const tankMul = opts.upgrades && opts.upgrades.tanks ? 0.82 : 1;
  const roughMul = opts.route === 'canyon' ? 1.14 : 1.0;
  // +15% for climb, turns and the approach pattern: measured sorties
  // burned 2-10 points more than the raw cruise figure (v3 check).
  const burnRate = (0.02 + Math.max(0.45, state.throttle) * 0.11) * tankMul * roughMul * 1.15;
  const arrivalFuel = state.fuel - burnRate * seconds;
  return { dist, seconds, arrivalFuel, reachable: arrivalFuel > 2, alongWind };
}

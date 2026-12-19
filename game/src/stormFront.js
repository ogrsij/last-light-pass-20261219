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

// Two ways north: the canyon is short, low and rough; the ridge detour
// is long, high and calm. Both are priced in minutes and fuel.
export function planRoutes(from, to, mission, fuelNow) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const direct = Math.hypot(dx, dz);
  const mk = (id, name, distMul, rough, note) => {
    const dist = direct * distMul;
    const minutes = dist / 46 / 60;
    const fuelNeed = minutes * 60 * (0.085 + rough * 0.045);
    return {
      id, name, dist, minutes, fuelNeed, rough, note,
      margin: fuelNow - fuelNeed,
      verdict: fuelNow - fuelNeed > 14 ? 'COMFORTABLE' : fuelNow - fuelNeed > 0 ? 'TIGHT' : 'NOT ENOUGH FUEL',
    };
  };
  return [
    mk('canyon', 'Canyon Route', 1.04, 0.9, 'Short & low. Crosswinds, turbulence, little room to glide.'),
    mk('ridge', 'Ridge Detour', 1.38, 0.25, 'Long & high. Calmer air, a glide to the valley floor if she quits.'),
  ];
}

// Live arrival prediction shown on the HUD: fuel at destination if the
// pilot holds something like the present pace.
export function fuelPrediction(state, target) {
  const dist = Math.hypot(target.x - state.x, target.z - state.z);
  const groundSpeed = Math.max(12, state.speed);
  const seconds = dist / groundSpeed;
  const burnRate = 0.02 + state.throttle * 0.11;
  const arrivalFuel = state.fuel - burnRate * seconds;
  return { dist, seconds, arrivalFuel, reachable: arrivalFuel > 2 };
}

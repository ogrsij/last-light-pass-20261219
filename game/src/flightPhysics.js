// flightPhysics.js — a forgiving but honest flight model.
// Throttle drives airspeed, pitch trades speed for height, bank turns,
// yaw skids, and below the stall the nose drops whether you like it or
// not. Wind is a real velocity added to the aeroplane's own, so a
// crosswind genuinely pushes you off the strip.

export const AIRCRAFT = {
  stallSpeed: 24,        // m/s indicated
  maxSpeed: 72,
  rotateSpeed: 27,
  fuelBurnCruise: 0.11, // % per second at full throttle
};

export function newFlightState(start, heading) {
  return {
    x: start.x, z: start.z, alt: start.alt,
    heading, pitch: 0, roll: 0, yawRate: 0,
    speed: 0, throttle: 0, verticalSpeed: 0,
    fuel: 100, onGround: true, stalled: false,
    damage: { engine: 0, wing: 0, gear: 0, tail: 0 },
    gForce: 1, time: 0,
  };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// input: {pitch:-1..1, roll:-1..1, yaw:-1..1, throttle:-1..1, brake:bool}
// env:   {windX, windZ, turbulence, groundAlt, upgrades}
export function stepFlight(s, input, env, dt) {
  s.time += dt;
  const up = env.upgrades || {};
  s.throttle = clamp(s.throttle + input.throttle * dt * 0.55, 0, 1);

  // --- airspeed: thrust against drag, gravity along the flight path
  const engineHealth = 1 - s.damage.engine * 0.55;
  const thrust = s.throttle * 15.5 * engineHealth * (up.engine ? 1.14 : 1);
  const drag = 0.0038 * s.speed * s.speed + (s.onGround ? 1.6 : 0.25);
  const gravityAlong = -Math.sin(s.pitch) * 9.8;
  if (s.fuel <= 0) s.throttle = 0;
  s.speed = clamp(s.speed + (thrust - drag + gravityAlong) * dt, 0, AIRCRAFT.maxSpeed + 18);
  if (input.brake && s.onGround) s.speed = Math.max(0, s.speed - 9 * dt);

  // --- control authority grows with airspeed; a parked aeroplane is a barn
  const authority = clamp(s.speed / 34, 0, 1.15) * (1 - s.damage.wing * 0.35);
  s.stalled = !s.onGround && s.speed < AIRCRAFT.stallSpeed;
  const targetRoll = input.roll * 0.95 * authority;
  s.roll += (targetRoll - s.roll) * Math.min(1, dt * 3.2);
  const pitchRate = input.pitch * 0.62 * authority;
  s.pitch = clamp(s.pitch + pitchRate * dt, -0.62, 0.55);
  if (s.stalled) s.pitch = clamp(s.pitch - dt * 0.55, -0.62, 0.55); // nose drops
  if (s.onGround && s.speed < AIRCRAFT.rotateSpeed) s.pitch *= Math.max(0, 1 - dt * 4);

  // --- turning: bank does the work, rudder trims and skids
  const turnRate = Math.tan(s.roll) * 9.8 / Math.max(18, s.speed);
  s.yawRate = input.yaw * 0.32 * authority;
  s.heading = wrapAngle(s.heading + (turnRate + s.yawRate) * dt);
  s.gForce = 1 / Math.max(0.35, Math.cos(s.roll));

  // --- climb and descent
  const lift = clamp((s.speed - AIRCRAFT.stallSpeed) / 26, 0, 1);
  let vs = Math.sin(s.pitch) * s.speed * (0.35 + 0.65 * lift);
  if (s.stalled) vs -= (AIRCRAFT.stallSpeed - s.speed) * 0.55;
  s.verticalSpeed += (vs - s.verticalSpeed) * Math.min(1, dt * 2.4);

  // --- turbulence shakes the airframe, worse near the storm wall
  const turb = env.turbulence || 0;
  const shake = Math.sin(s.time * 7.3) * Math.cos(s.time * 5.1) * turb;
  s.roll += shake * dt * 0.35;
  s.pitch = clamp(s.pitch + Math.sin(s.time * 6.1 + 2) * turb * dt * 0.12, -0.7, 0.6);

  // --- move through the air, then let the wind move the air
  const vx = Math.sin(s.heading) * s.speed + env.windX;
  const vz = Math.cos(s.heading) * s.speed + env.windZ;
  s.x += vx * dt;
  s.z += vz * dt;
  s.alt += s.verticalSpeed * dt;

  // --- ground contact is judged by the caller; here we only clamp
  if (s.alt <= env.groundAlt) {
    s.alt = env.groundAlt;
    if (s.verticalSpeed < 0) s.verticalSpeed = 0;
  }

  // --- fuel: throttle and climb burn it, gliding sips it. The rough
  // canyon route burns extra (constant power corrections); the calm
  // ridge does not. env.burnMul carries that route difference.
  const burn = (0.02 + s.throttle * AIRCRAFT.fuelBurnCruise)
    * (up.tanks ? 0.82 : 1) * (env.burnMul || 1)
    * (1 + Math.max(0, s.verticalSpeed) * 0.012);
  s.fuel = Math.max(0, s.fuel - burn * dt);
  return s;
}

export function headingDeg(s) {
  return ((s.heading * 180 / Math.PI) % 360 + 360) % 360;
}

export function compassPoint(deg) {
  const pts = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return pts[Math.round(deg / 45) % 8];
}

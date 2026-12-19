// debrief.js — the flight recorder's verdict.
// Every sortie ends with a graded debrief: touchdown speed, sink rate,
// centreline, attitude, fuel and damage, plus a plain-words cause and
// the one thing to do better next time. Success and failure both teach.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function gradeLanding(touch) {
  // touch: {speed, sink, lateral, rollDeg, pitchDeg, onStrip}
  const parts = {
    speed: clamp(100 - Math.max(0, touch.speed - 30) * 3.2, 0, 100),
    sink: clamp(100 - Math.max(0, Math.abs(touch.sink) - 1.2) * 16, 0, 100),
    centreline: clamp(100 - touch.lateral * 2.4, 0, 100),
    attitude: clamp(100 - Math.abs(touch.rollDeg) * 3.4 - Math.max(0, -touch.pitchDeg) * 4, 0, 100),
  };
  if (!touch.onStrip) parts.centreline = Math.min(parts.centreline, 25);
  const score = Math.round(parts.speed * 0.28 + parts.sink * 0.34 + parts.centreline * 0.2 + parts.attitude * 0.18);
  const label = score >= 88 ? 'GREASED IT' : score >= 72 ? 'A FINE ARRIVAL' : score >= 52 ? 'DOWN IN ONE PIECE' : score >= 32 ? 'A HARD ARRIVAL' : 'THE GROUND WON';
  return { parts, score, label };
}

export function rankFor(score) {
  if (score >= 92) return 'S — VALLEY LEGEND';
  if (score >= 82) return 'A — MOUNTAIN PILOT';
  if (score >= 68) return 'B — RELIABLE HAND';
  if (score >= 50) return 'C — STILL LEARNING';
  return 'D — LUCKY TO BE HERE';
}

export function debriefSortie(result) {
  const lines = [];
  let advice = 'Fly the same profile again and shave the sink rate.';
  if (result.outcome === 'delivered') {
    lines.push(`Cargo delivered to ${result.destination}. The village lights stay on another night.`);
    if (result.landing && result.landing.score < 60) advice = 'Arrive slower: throttle back earlier and let her settle, not drop.';
    else if (result.fuelLeft < 12) advice = 'You landed on fumes. Take the shorter route, or cruise leaner.';
    else if (result.ringsHit < result.ringsTotal) advice = 'Thread every guide ring for the full bonus next time.';
    else advice = 'Textbook. Try it in worse weather for the medal.';
  } else if (result.outcome === 'crashed') {
    lines.push(`The aeroplane came to grief short of ${result.destination}.`);
    advice = result.cause === 'stall'
      ? 'She stalled: keep the speed above the white arc, especially in turns.'
      : result.cause === 'terrain'
        ? 'The valley walls are unforgiving. Climb before you turn toward high ground.'
        : 'A gentler touchdown: flare late, sink under 2 m/s, wings level.';
  } else if (result.outcome === 'fuel') {
    lines.push('The tanks ran dry and the valley decided the rest.');
    advice = 'Watch the arrival-fuel prediction, not the gauge. Divert early.';
  } else if (result.outcome === 'timeout') {
    lines.push('The light — and the patient — could not wait any longer.');
    advice = 'Take the canyon when time matters, and cruise at full song.';
  } else if (result.outcome === 'diverted') {
    lines.push(`You put her down safely at ${result.destination} instead. A live pilot flies again.`);
    advice = 'A diversion is good judgement. Repair, refuel, and re-attempt.';
  }
  const missionScore = Math.round(clamp(
    (result.outcome === 'delivered' ? 55 : result.outcome === 'diverted' ? 22 : 0)
    + (result.landing ? result.landing.score * 0.3 : 0)
    + (result.ringsTotal ? (result.ringsHit / result.ringsTotal) * 10 : 5)
    + clamp(result.fuelLeft, 0, 30) * 0.17
    - result.damageTotal * 22, 0, 100));
  return { lines, advice, missionScore, rank: rankFor(missionScore) };
}

export function medalsFor(result, mission) {
  const medals = [];
  if (result.outcome === 'delivered' && result.landing && result.landing.score >= 88) medals.push('SILK TOUCHDOWN');
  if (result.outcome === 'delivered' && result.fuelLeft >= 35) medals.push('LEAN BURN');
  if (result.ringsTotal > 0 && result.ringsHit === result.ringsTotal) medals.push('RING THREADER');
  if (result.outcome === 'delivered' && mission.storm >= 0.6) medals.push('STORM RUNNER');
  if (result.outcome === 'delivered' && result.damageTotal === 0) medals.push('NOT A SCRATCH');
  return medals;
}

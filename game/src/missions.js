// missions.js — the six sorties of the mountain rescue service.
// Each mission asks for a different skill: a first delivery, a crosswind
// landing, a timed medicine run, a search, a fuel-starved diversion and
// the final storm rescue. Weather, wind, fuel and cargo all differ.

export const VILLAGES = [
  { id: 'kestrel', name: 'Kestrel Field', x: 0, z: 0, runway: 0.5, houses: 26, hue: '#c8a165' },
  { id: 'alder', name: 'Alder Hollow', x: 2600, z: 3400, runway: 2.4, houses: 18, hue: '#b98a5e' },
  { id: 'brine', name: 'Brinewatch', x: -3400, z: 5200, runway: 1.1, houses: 22, hue: '#a8b6b0' },
  { id: 'cinder', name: 'Cinder Pass', x: 5200, z: 7600, runway: 2.9, houses: 14, hue: '#c47b58' },
  { id: 'dunmore', name: 'Dunmore', x: -1800, z: 9800, runway: 0.2, houses: 30, hue: '#d0b078' },
  { id: 'ember', name: 'Emberfall', x: 3600, z: 12400, runway: 1.8, houses: 20, hue: '#bd6a4e' },
  { id: 'frost', name: 'Frostmere', x: -4200, z: 14200, runway: 2.7, houses: 16, hue: '#b9c9d4' },
];

export const villageById = (id) => VILLAGES.find((v) => v.id === id);

export const MISSIONS = [
  {
    id: 'first-delivery', name: 'First Delivery', from: 'kestrel', to: 'alder',
    cargo: 'Mail & winter stores', brief: 'A gentle first sortie. Learn the valley, thread the two guide rings, and put her down softly at Alder Hollow.',
    timeOfDay: 0.32, wind: 4, windFrom: 250, storm: 0.08, fuel: 100, rings: 2,
    urgency: 'ROUTINE', reward: 120, skill: 'Take-off, cruise, first landing',
  },
  {
    id: 'crosswind', name: 'Crosswind', from: 'alder', to: 'brine',
    cargo: 'Lamp oil & rope', brief: 'A stiff westerly is funnelling down the Brinewatch strip. Crab into wind, kick her straight late, and mind the gusts.',
    timeOfDay: 0.45, wind: 17, windFrom: 270, storm: 0.22, fuel: 92, rings: 2,
    urgency: 'PRIORITY', reward: 170, skill: 'Crosswind approach & gust discipline',
  },
  {
    id: 'medicine-run', name: 'Medicine Run', from: 'brine', to: 'cinder',
    cargo: 'Fever medicine', brief: 'Fever at Cinder Pass and the light is going. Beat the clock — but a wrecked aeroplane delivers nothing.',
    timeOfDay: 0.68, wind: 9, windFrom: 210, storm: 0.35, fuel: 84, rings: 3, timeLimit: 330,
    urgency: 'URGENT', reward: 230, skill: 'Speed against the clock',
  },
  {
    id: 'missing-pilot', name: 'Missing Pilot', from: 'cinder', to: 'dunmore',
    cargo: 'Search & rescue kit', brief: 'Old Tam never arrived. Find his beacon somewhere off the direct line, mark the wreck, then land at Dunmore with the news.',
    timeOfDay: 0.55, wind: 7, windFrom: 160, storm: 0.3, fuel: 96, rings: 0, search: true,
    urgency: 'URGENT', reward: 260, skill: 'Search pattern & beacon homing',
  },
  {
    id: 'no-way-back', name: 'No Way Back', from: 'dunmore', to: 'ember',
    cargo: 'Generator parts', brief: 'The storm has shut the pass behind you and the tanks are half dry. Choose your route like your life depends on it. It does.',
    timeOfDay: 0.78, wind: 13, windFrom: 300, storm: 0.62, fuel: 28, rings: 2,
    urgency: 'CRITICAL', reward: 320, skill: 'Fuel, route choice, no diversion',
  },
  {
    id: 'last-light', name: 'Last Light', from: 'ember', to: 'frost',
    cargo: 'Evacuation supplies', brief: 'The storm of the decade is closing the valley. One last flight into Frostmere before dark — the pass must stay open.',
    timeOfDay: 0.9, wind: 19, windFrom: 285, storm: 0.9, fuel: 78, rings: 3, timeLimit: 450,
    urgency: 'CRITICAL', reward: 450, skill: 'Storm flying & the final landing',
  },
];

export const URGENCY_COLORS = {
  ROUTINE: '#8fb996', PRIORITY: '#d8b25c', URGENT: '#d97b4f', CRITICAL: '#c94f42',
};

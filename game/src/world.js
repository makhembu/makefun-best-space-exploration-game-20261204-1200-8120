import { WORLD, SHIP, PALETTE } from './config.js';
import { createRandom, range, pick, dist, clamp } from './random.js';

const PLANET_NAMES = [
  'Cinderis','Nyra','Brinefall','Kest','Auralis','Mire-9','Vesper','Orum',
  'Tallow','Iris Veil','Dunemarch','Hollow-6','Saffron','Luma','Kite','Rimegate'
];
const FLORA = ['glass ferns','spore reeds','iron moss','lumen kelp','dustwillows','prism vines'];
const FAUNA = ['drift whales','micromoths','shell skitters','sky jellies','basalt beetles','echo rays'];
const MINERALS = ['aurite','cobalt dust','void salt','sunshard','glimmer ore','titan flecks'];
const ATMOS = ['thin nitrogen','argon haze','methane mist','breathable mix','toxic sulfur','ionized helium'];
const TAGLINES = [
  'A quiet world with a listening sky.',
  'Storm bands carve the horizon.',
  'Old impact scars glitter with ore.',
  'A cold moon that hums at dawn.',
  'The surface sings under the rover.',
  'Ruins of light flicker below.'
];

let uid = 1;
function id() { return uid++; }

function makePlanet(rand, x, y, forced) {
  const r = forced?.r ?? range(rand, 55, 120);
  const biome = forced?.biome ?? pick(rand, ['ember','ice','jungle','desert','ocean','crystal','gas','rock']);
  const color = forced?.color ?? pick(rand, PALETTE.planet);
  const name = forced?.name ?? pick(rand, PLANET_NAMES);
  const richness = forced?.richness ?? range(rand, 0.4, 1.2);
  const hazard = forced?.hazard ?? range(rand, 0.05, 0.45);
  const gravity = range(rand, 0.4, 1.4);
  const hasRings = rand() < 0.35;
  const moons = rand() < 0.5 ? ((rand() * 2) | 0) + 1 : 0;
  return {
    id: id(), kind: 'planet', name, x, y, r, biome, color,
    richness, hazard, gravity, hasRings, moons,
    atmosphere: pick(rand, ATMOS),
    flora: pick(rand, FLORA),
    fauna: pick(rand, FAUNA),
    mineral: pick(rand, MINERALS),
    tagline: pick(rand, TAGLINES),
    scanned: false, surveyed: false, landed: false,
    deposits: Math.max(2, Math.floor(3 + richness * 5)),
    maxDeposits: Math.max(2, Math.floor(3 + richness * 5)),
    discoveredAt: 0,
    orbitR: r + range(rand, 80, 160),
    orbitSpeed: range(rand, 0.05, 0.18) * (rand() < 0.5 ? -1 : 1),
    orbitPhase: rand() * Math.PI * 2,
    secret: !!forced?.secret,
    beacon: !!forced?.beacon,
  };
}

function makeAsteroid(rand, x, y) {
  const r = range(rand, 8, 26);
  return { id:id(), kind:'asteroid', x, y, r, rot: rand()*Math.PI*2, spin: range(rand,-0.8,0.8), verts: makeRock(rand, r), ore: Math.floor(range(rand,1,4)), alive:true };
}
function makeRock(rand, r) {
  const n = 7 + ((rand()*5)|0);
  const pts = [];
  for (let i=0;i<n;i++){ const a = (i/n)*Math.PI*2; const m = r * range(rand,0.65,1.2); pts.push({x:Math.cos(a)*m, y:Math.sin(a)*m}); }
  return pts;
}

function makeOutpost(rand, x, y) {
  return { id:id(), kind:'outpost', name: pick(rand, ['Waystation Kilo','Drift Dock','Sable Relay','Hearth-7']), x, y, r: 34, visited:false };
}
function makeDerelict(rand, x, y) {
  return { id:id(), kind:'derelict', name: pick(rand,['Hollow Kite','I.S. Marrow','Wreck 12-B','Glass Moth']), x, y, r: 28, loot: Math.floor(range(rand,8,20)), crystals: Math.floor(range(rand,1,4)), looted:false };
}
function makeAnomaly(rand, x, y) {
  return { id:id(), kind:'anomaly', name: pick(rand,['Singing Rift','Lumen Fold','Grave Wake','Echo Lens','Tide Shell']), x, y, r: 42, pulse: rand()*Math.PI*2, sampled:false };
}

function placeAway(rand, items, minDist, radius, tries=200) {
  for (let i=0;i<tries;i++) {
    const a = rand()*Math.PI*2;
    const d = Math.sqrt(rand()) * radius;
    const x = Math.cos(a)*d;
    const y = Math.sin(a)*d;
    let ok = Math.hypot(x,y) > 260;
    for (const it of items) { if (dist(x,y,it.x,it.y) < minDist) { ok = false; break; } }
    if (ok) return {x,y};
  }
  return {x: range(rand,-radius*0.7,radius*0.7), y: range(rand,-radius*0.7,radius*0.7)};
}

export function createWorld(seed) {
  const rand = createRandom(seed);
  uid = 1;
  const planets = [];
  const asteroids = [];
  const outposts = [];
  const derelicts = [];
  const anomalies = [];
  const particles = [];
  const stars = [];
  for (let i=0;i<WORLD.starCount;i++) stars.push({ x:(rand()*2-1)*WORLD.radius*1.1, y:(rand()*2-1)*WORLD.radius*1.1, s: range(rand,0.5,2.2), a: range(rand,0.2,1), tw: range(rand,0.2,1.8) });

  // Guaranteed nearby starter cluster
  const starter = [
    makePlanet(rand, 420, -220, { name:'Cinderis', biome:'ember', color:'#ffb36b', r:72, richness:0.7, hazard:0.08 }),
    makePlanet(rand, -520, 180, { name:'Nyra', biome:'ice', color:'#7dd3ff', r:64, richness:0.6, hazard:0.1 }),
    makePlanet(rand, 120, 640, { name:'Brinefall', biome:'ocean', color:'#8fffe0', r:86, richness:0.9, hazard:0.15 }),
  ];
  planets.push(...starter);

  while (planets.length < WORLD.planetCount - 1) {
    const p = placeAway(rand, planets, 320, WORLD.radius - 300);
    planets.push(makePlanet(rand, p.x, p.y));
  }
  // Hidden/outer beacon world
  const beaconPos = placeAway(rand, planets, 500, WORLD.radius - 200);
  planets.push(makePlanet(rand, beaconPos.x, beaconPos.y, { name:'Auralis Prime', biome:'crystal', color:'#d5b3ff', r:132, richness:1.3, hazard:0.35, secret:true, beacon:true }));

  for (let i=0;i<WORLD.outpostCount;i++) { const p = placeAway(rand, [...planets,...outposts], 700, WORLD.radius-250); outposts.push(makeOutpost(rand,p.x,p.y)); }
  for (let i=0;i<WORLD.derelictCount;i++) { const p = placeAway(rand, [...planets,...outposts,...derelicts], 450, WORLD.radius-200); derelicts.push(makeDerelict(rand,p.x,p.y)); }
  for (let i=0;i<WORLD.anomalyCount;i++) { const p = placeAway(rand, [...planets,...outposts,...derelicts,...anomalies], 500, WORLD.radius-200); anomalies.push(makeAnomaly(rand,p.x,p.y)); }
  for (let i=0;i<WORLD.asteroidCount;i++) { const p = placeAway(rand, [...planets,...outposts,...derelicts,...anomalies], 90, WORLD.radius-120); asteroids.push(makeAsteroid(rand,p.x,p.y)); }

  const ship = {
    x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI/2, radius: SHIP.radius,
    fuel: WORLD.startFuel, hull: WORLD.startHull, crystals: 0, scrap: 0,
    cargo: 0, cargoMax: SHIP.cargoMax,
    landed: false, landedOn: null, scanning: null, scanProgress: 0,
    mining: null, mineProgress: 0, thrusting: false, invuln: 0, dead: false,
    trail: [],
  };

  const state = {
    seed, rand, stars, planets, asteroids, outposts, derelicts, anomalies, particles,
    ship,
    cam: { x: 0, y: 0, zoom: 1 },
    time: 0,
    day: 0,
    daysLimit: WORLD.daysLimit,
    score: 0,
    discovered: 0,
    surveyed: 0,
    charted: 0,
    log: [],
    message: 'Welcome to the Ember Reach. Scan worlds, mine crystals, wake the First Beacon.',
    messageT: 6,
    objective: 'Chart 10 worlds to reveal the First Beacon.',
    beaconRevealed: false,
    beaconAwake: false,
    gameOver: false,
    victory: false,
    reason: '',
    stats: { distance: 0, hazardsSurvived: 0, samples: 0 },
  };

  function log(text, tone='info') {
    state.log.unshift({ text, tone, age: 0 });
    if (state.log.length > 9) state.log.length = 9;
    state.message = text;
    state.messageT = 4.5;
  }

  function revealBeacon() {
    if (state.beaconRevealed) return;
    state.beaconRevealed = true;
    log('Long-range array aligned. Auralis Prime is now marked on your map.', 'good');
    state.objective = 'Reach Auralis Prime and ignite the First Beacon.';
  }

  function syncCounts() {
    state.discovered = planets.filter(p => p.scanned).length;
    state.surveyed = planets.filter(p => p.surveyed).length;
    state.charted = planets.filter(p => p.scanned || p.surveyed).length;
    if (!state.beaconRevealed && state.charted >= WORLD.beaconNeed) revealBeacon();
    if (state.beaconRevealed && !state.beaconAwake) {
      const b = planets.find(p=>p.beacon);
      if (b) {
        const d = Math.floor(Math.hypot(ship.x-b.x, ship.y-b.y));
        state.objective = `Beacon revealed: reach Auralis Prime (${d}u), land, and press Q to ignite.`;
      }
    }
  }

  function nearestPlanet(rangeMax=220) {
    let best = null, bd = rangeMax;
    for (const p of planets) {
      const d = dist(ship.x, ship.y, p.x, p.y) - p.r;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  function nearestOutpost(rangeMax=120) {
    let best=null, bd=rangeMax;
    for (const o of outposts) { const d=dist(ship.x,ship.y,o.x,o.y); if (d<bd){bd=d; best=o;} }
    return best;
  }
  function nearestDerelict(rangeMax=90) {
    let best=null, bd=rangeMax;
    for (const d of derelicts) { if (d.looted) continue; const dd=dist(ship.x,ship.y,d.x,d.y); if (dd<bd){bd=dd; best=d;} }
    return best;
  }
  function nearestAnomaly(rangeMax=120) {
    let best=null, bd=rangeMax;
    for (const a of anomalies) { const dd=dist(ship.x,ship.y,a.x,a.y); if (dd<bd){bd=dd; best=a;} }
    return best;
  }

  function reset() {
    // not used after init; kept for shot determinism via fresh createWorld
  }

  syncCounts();
  log('Survey skiff Kestrel online. Fuel is finite. Scan before you commit.', 'info');

  return { state, log, syncCounts, nearestPlanet, nearestOutpost, nearestDerelict, nearestAnomaly, revealBeacon };
}

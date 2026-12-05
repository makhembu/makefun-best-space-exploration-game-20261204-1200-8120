export const W = 1280;
export const H = 720;
export const TAU = Math.PI * 2;

export const PALETTE = {
  bg: '#05070f',
  deep: '#0a1020',
  nebulaA: '#2a1a4a',
  nebulaB: '#0f3a4a',
  nebulaC: '#4a1f3a',
  star: '#f6f7ff',
  starDim: '#8ea0c8',
  ui: '#e9f2ff',
  uiDim: '#8ea2c2',
  panel: 'rgba(10,18,34,0.82)',
  panelLine: 'rgba(120,180,255,0.25)',
  accent: '#7cf4d6',
  accent2: '#ffcc6a',
  danger: '#ff6f7a',
  ok: '#7dffa0',
  fuel: '#ffcc6a',
  hull: '#7cf4d6',
  crystal: '#b58cff',
  scan: '#7ad7ff',
  planet: ['#ffb36b','#7dd3ff','#b8ff8a','#ff8fb1','#d5b3ff','#8fffe0','#ffd36a','#9fb6ff'],
};

export const FONT = '"Trebuchet MS", "Segoe UI", sans-serif';

export const SHIP = {
  radius: 12,
  thrust: 210,
  maxSpeed: 260,
  friction: 0.992,
  turnRate: 4.2,
  brake: 0.96,
  hullMax: 100,
  fuelMax: 100,
  cargoMax: 18,
};

export const WORLD = {
  radius: 4200,
  planetCount: 14,
  asteroidCount: 140,
  starCount: 260,
  anomalyCount: 6,
  derelictCount: 4,
  outpostCount: 3,
  startFuel: 100,
  startHull: 100,
  daysLimit: 55,
  dayRate: 0.018, // days per second of flight thrusting/time
  scanTime: 2.2,
  mineTime: 4.5,
  beaconNeed: 10,
};

export const CAMERA = { lerp: 0.08 };

export const BEST_KEY = 'stellar-wake.best';

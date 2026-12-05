import { W, H, TAU, PALETTE, FONT, SHIP, WORLD, CAMERA, BEST_KEY } from './config.js';
import { createRandom, clamp, lerp, dist, range } from './random.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createWorld } from './world.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const input = createInput(canvas);
const audio = createAudio();

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : ((Math.random() * 0xffffffff) >>> 0);

let world = createWorld(seed);
let screen = 'title'; // title, play, pause, over, win
let best = loadBest();
let cam = { x: world.state.ship.x, y: world.state.ship.y, zoom: 1 };
let viewScale = 1, viewX = 0, viewY = 0;
let last = performance.now();
let acc = 0;
const STEP = 1 / 60;
let helpPulse = 0;
let mapOpen = false;
let autopilot = null; // for shots
let shotReadyPaints = 0;

function loadBest() {
  try { return Number.parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch { return 0; }
}
function saveBest(v) {
  try { localStorage.setItem(BEST_KEY, String(v)); } catch {}
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  viewScale = Math.min(canvas.width / W, canvas.height / H);
  viewX = (canvas.width - W * viewScale) / 2;
  viewY = (canvas.height - H * viewScale) / 2;
}
window.addEventListener('resize', resize);
resize();

function announce(msg) { statusEl.textContent = msg; }

function resetRun(newSeed = ((Math.random() * 0xffffffff) >>> 0)) {
  world = createWorld(newSeed);
  cam.x = world.state.ship.x; cam.y = world.state.ship.y;
  mapOpen = false;
  screen = 'play';
  announce('Flight started. Chart the Ember Reach.');
}

function titleStart() {
  audio.unlock();
  resetRun(seed);
}

function endRun(victory, reason) {
  const s = world.state;
  s.gameOver = true;
  s.victory = victory;
  s.reason = reason;
  screen = victory ? 'win' : 'over';
  const total = scoreTotal();
  if (total > best) { best = total; saveBest(best); }
  announce((victory ? 'Victory. ' : 'Mission ended. ') + reason);
}

function scoreTotal() {
  const s = world.state;
  return Math.max(0, Math.floor(s.score + s.crystals * 35 + s.surveyed * 60 + s.discovered * 20 + (s.beaconAwake ? 500 : 0) + Math.max(0, s.daysLimit - s.day) * 8));
}

function addParticle(x,y,vx,vy,life,color,size) {
  world.state.particles.push({x,y,vx,vy,life,max:life,color,size});
}
function burst(x,y,count,color,speed=80,life=0.8,size=2.5) {
  for (let i=0;i<count;i++) {
    const a = Math.random()*TAU;
    const m = Math.random()*speed;
    addParticle(x,y,Math.cos(a)*m,Math.sin(a)*m,life*(0.5+Math.random()*0.7),color,size*(0.5+Math.random()));
  }
}

function update(dt) {
  const s = world.state;
  if (s.gameOver) return;
  s.time += dt;
  if (s.messageT > 0) s.messageT -= dt;
  helpPulse += dt;

  const ship = s.ship;
  if (ship.invuln > 0) ship.invuln -= dt;

  // input
  let turn = 0;
  if (input.down('ArrowLeft') || input.down('KeyA')) turn -= 1;
  if (input.down('ArrowRight') || input.down('KeyD')) turn += 1;
  let thrust = 0;
  if (input.down('ArrowUp') || input.down('KeyW')) thrust += 1;
  if (input.down('ArrowDown') || input.down('KeyS')) thrust -= 0.45;
  const boosting = (input.down('ShiftLeft') || input.down('ShiftRight')) && ship.fuel > 0 && !ship.landed;
  const brake = input.down('Space');

  if (input.consumePressed('KeyM')) { audio.unlock(); const muted = audio.toggleMute(); s.message = muted ? 'Audio muted.' : 'Audio on.'; s.messageT = 1.5; }
  if (input.consumePressed('Tab')) { mapOpen = !mapOpen; audio.blip(); }
  if (input.consumePressed('Escape')) { if (screen === 'play') { screen = 'pause'; announce('Paused.'); } else if (screen === 'pause') { screen = 'play'; announce('Resumed.'); } }

  if (ship.dead) return;

  // actions
  if (input.consumePressed('KeyE')) tryScanOrSample();
  if (input.consumePressed('KeyF')) tryLandOrMineOrDock();
  if (input.consumePressed('KeyR')) tryRefuelOrRepair();
  if (input.consumePressed('KeyQ')) tryBeacon();

  // mouse aim assist: hold mouse to steer gently toward cursor
  if (input.mouse.down && !ship.landed && !mapOpen) {
    const wx = cam.x + (input.mouse.x - canvas.width/2) / viewScale;
    const wy = cam.y + (input.mouse.y - canvas.height/2) / viewScale;
    const target = Math.atan2(wy - ship.y, wx - ship.x);
    let diff = normalizeAngle(target - ship.angle);
    ship.angle += clamp(diff, -SHIP.turnRate*dt*0.8, SHIP.turnRate*dt*0.8);
  }

  // movement
  if (!ship.landed) {
    ship.angle += turn * SHIP.turnRate * dt;
    const power = SHIP.thrust * (boosting ? 1.75 : 1);
    if (thrust !== 0 && ship.fuel > 0.02) {
      ship.vx += Math.cos(ship.angle) * power * thrust * dt;
      ship.vy += Math.sin(ship.angle) * power * thrust * dt;
      const burn = (boosting ? 10.5 : 5.8) * dt * Math.abs(thrust);
      ship.fuel = Math.max(0, ship.fuel - burn);
      ship.thrusting = true;
      s.day += WORLD.dayRate * dt * (boosting ? 1.5 : 1);
      if (Math.random() < 0.7) {
        const bx = ship.x - Math.cos(ship.angle)*14;
        const by = ship.y - Math.sin(ship.angle)*14;
        addParticle(bx + (Math.random()-0.5)*4, by + (Math.random()-0.5)*4, -ship.vx*0.05+(Math.random()-0.5)*30, -ship.vy*0.05+(Math.random()-0.5)*30, 0.35+Math.random()*0.2, boosting?'#9fe7ff':'#ffcc8a', 2+Math.random()*2);
      }
    } else {
      ship.thrusting = false;
    }
    if (brake) { ship.vx *= Math.pow(SHIP.brake, dt*60); ship.vy *= Math.pow(SHIP.brake, dt*60); ship.fuel = Math.max(0, ship.fuel - 1.2*dt); }
    // passive drift
    ship.vx *= Math.pow(SHIP.friction, dt*60);
    ship.vy *= Math.pow(SHIP.friction, dt*60);
    const sp = Math.hypot(ship.vx, ship.vy);
    const maxS = SHIP.maxSpeed * (boosting ? 1.25 : 1);
    if (sp > maxS) { ship.vx = ship.vx/sp*maxS; ship.vy = ship.vy/sp*maxS; }
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;
    s.stats.distance += sp * dt;
  } else {
    ship.vx *= 0.8; ship.vy *= 0.8; ship.thrusting = false;
    // landed: gentle life support drain
    ship.fuel = Math.max(0, ship.fuel - 0.15*dt);
    s.day += WORLD.dayRate * dt * 0.25;
  }

  // bounds
  const d0 = Math.hypot(ship.x, ship.y);
  if (d0 > WORLD.radius) {
    const nx = ship.x/d0, ny = ship.y/d0;
    ship.x = nx*WORLD.radius; ship.y = ny*WORLD.radius;
    const dot = ship.vx*nx + ship.vy*ny;
    ship.vx -= dot*nx; ship.vy -= dot*ny;
  }

  // scanning progress
  if (ship.scanning) {
    const target = ship.scanning;
    if (dist(ship.x,ship.y,target.x,target.y) > target.r + 260 || ship.landed) { ship.scanning = null; ship.scanProgress = 0; s.message='Scan interrupted.'; s.messageT=1.5; }
    else {
      ship.scanProgress += dt;
      if (Math.random() < 0.3) addParticle(target.x + (Math.random()-0.5)*target.r*1.5, target.y + (Math.random()-0.5)*target.r*1.5, (Math.random()-0.5)*20,(Math.random()-0.5)*20,0.4,'#7ad7ff',2);
      if (ship.scanProgress >= WORLD.scanTime) {
        target.scanned = true;
        target.discoveredAt = s.day;
        ship.scanning = null; ship.scanProgress = 0;
        s.score += 50;
        world.syncCounts();
        audio.scan();
        burst(target.x, target.y, 18, '#7ad7ff', 60, 0.7, 2.5);
        s.log.unshift({text:`Scanned ${target.name}: ${target.biome} world, ${target.mineral}.`, tone:'good', age:0});
        s.message = `${target.name} charted. ${target.tagline}`;
        s.messageT = 4;
        announce(s.message);
        if (target.secret && !s.beaconAwake) { s.objective = 'Land on Auralis Prime and ignite the First Beacon.'; }
      }
    }
  }

  // mining progress
  if (ship.mining) {
    const p = ship.mining;
    ship.mineProgress += dt;
    if (Math.random() < 0.5) addParticle(ship.x + (Math.random()-0.5)*20, ship.y + (Math.random()-0.5)*10, (Math.random()-0.5)*30,-20-Math.random()*30,0.5,'#d5b3ff',2.2);
    if (ship.mineProgress >= WORLD.mineTime) {
      ship.mineProgress = 0;
      if (p.deposits > 0 && ship.crystals < ship.cargoMax) {
        p.deposits -= 1;
        ship.crystals += 1;
        s.score += 35;
        s.stats.samples += 1;
        audio.mine();
        burst(ship.x, ship.y-10, 10, '#d5b3ff', 50, 0.5, 2.2);
        s.message = `Extracted ${p.mineral}. Cargo ${ship.crystals}/${ship.cargoMax}.`;
        s.messageT = 2.2;
        if (p.deposits <= 0) { p.surveyed = true; world.syncCounts(); s.log.unshift({text:`${p.name} fully surveyed.`, tone:'good', age:0}); s.score += 80; audio.pickup(); }
      } else {
        ship.mining = null;
        if (ship.crystals >= ship.cargoMax) { s.message = 'Cargo full. Sell crystals at an outpost.'; s.messageT = 2.5; audio.error(); }
        else { s.message = 'No deposits remain here.'; s.messageT = 2; }
      }
    }
  }

  // anomaly pulse effect
  for (const a of s.anomalies) {
    a.pulse += dt;
    const d = dist(ship.x, ship.y, a.x, a.y);
    if (d < a.r + 30 && !ship.landed) {
      ship.fuel = Math.max(0, ship.fuel - 2.2*dt);
      ship.vx += Math.cos(a.pulse*2) * 12 * dt;
      ship.vy += Math.sin(a.pulse*2) * 12 * dt;
      if (Math.random() < 0.1) addParticle(ship.x+(Math.random()-0.5)*20, ship.y+(Math.random()-0.5)*20, (Math.random()-0.5)*40,(Math.random()-0.5)*40,0.4,'#9a7dff',2);
    }
  }

  // asteroid collisions
  for (const a of s.asteroids) {
    if (!a.alive) continue;
    a.rot += a.spin * dt;
    const d = dist(ship.x, ship.y, a.x, a.y);
    if (d < a.r + ship.radius + 2) {
      // push out
      const nx = (ship.x - a.x) / (d || 1);
      const ny = (ship.y - a.y) / (d || 1);
      const overlap = (a.r + ship.radius + 2) - d;
      ship.x += nx * overlap;
      ship.y += ny * overlap;
      const impact = Math.abs(ship.vx*nx + ship.vy*ny);
      ship.vx += nx * 60;
      ship.vy += ny * 60;
      if (ship.invuln <= 0 && impact > 25) {
        ship.hull = Math.max(0, ship.hull - (6 + impact*0.08));
        ship.invuln = 0.6;
        audio.hit();
        burst(ship.x, ship.y, 12, '#ff9a7a', 90, 0.5, 2.5);
        s.message = 'Hull hit by asteroid!';
        s.messageT = 1.8;
        if (ship.hull <= 0) return endRun(false, 'The Kestrel broke apart in the dark.');
      }
    }
  }

  // planet proximity hazard/landing hint
  for (const p of s.planets) {
    p.orbitPhase += p.orbitSpeed * dt * 0.2;
    const d = dist(ship.x, ship.y, p.x, p.y);
    if (d < p.r + 18 && !ship.landed) {
      // soft collision / gravity bump
      const nx = (ship.x - p.x) / (d || 1);
      const ny = (ship.y - p.y) / (d || 1);
      ship.x = p.x + nx * (p.r + 18);
      ship.y = p.y + ny * (p.r + 18);
      const impact = Math.abs(ship.vx*nx + ship.vy*ny);
      ship.vx = ship.vx*0.5 + nx*30;
      ship.vy = ship.vy*0.5 + ny*30;
      if (ship.invuln <= 0 && impact > 40) {
        ship.hull = Math.max(0, ship.hull - (8 + impact*0.12));
        ship.invuln = 0.8;
        audio.hit();
        burst(ship.x, ship.y, 10, '#ffcc88', 70, 0.4, 2);
        if (ship.hull <= 0) return endRun(false, `The Kestrel was lost against ${p.name}.`);
      }
    }
  }

  // outpost auto-service hint
  const op = world.nearestOutpost(55);
  if (op && !op.visited) { op.visited = true; s.message = `${op.name}: "Dock with F to refuel and sell crystals."`; s.messageT = 4; audio.blip(); }

  // particles
  for (let i=s.particles.length-1;i>=0;i--) {
    const p = s.particles[i];
    p.life -= dt;
    p.x += p.vx*dt; p.y += p.vy*dt; p.vx *= 0.96; p.vy *= 0.96;
    if (p.life <= 0) s.particles.splice(i,1);
  }

  // end conditions
  if (ship.fuel <= 0 && Math.hypot(ship.vx,ship.vy) < 5 && !ship.landed) {
    // stranded check: if no outpost nearby and cannot mine/sell
    const nearOp = world.nearestOutpost(180);
    if (!nearOp) {
      s.strandedT = (s.strandedT || 0) + dt;
      if (s.strandedT > 4) return endRun(false, 'Fuel exhausted. The Kestrel drifts silently forever.');
    }
  } else {
    s.strandedT = 0;
  }
  if (s.day >= s.daysLimit) return endRun(false, 'The 55-day survey window closed before the beacon woke.');

  // camera
  cam.x = lerp(cam.x, ship.x, CAMERA.lerp);
  cam.y = lerp(cam.y, ship.y, CAMERA.lerp);
}

function normalizeAngle(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }

function tryScanOrSample() {
  const s = world.state; const ship = s.ship;
  if (ship.landed) { s.message = 'Already landed. Press F to mine or launch.'; s.messageT = 2; audio.error(); return; }
  const p = world.nearestPlanet(260);
  if (!p) { s.message = 'No planet in scan range.'; s.messageT = 1.6; audio.error(); return; }
  if (p.scanned) { s.message = `${p.name} already scanned. ${p.surveyed ? 'Survey complete.' : 'Land with F to mine.'}`; s.messageT = 2.5; audio.blip(); return; }
  ship.scanning = p; ship.scanProgress = 0;
  s.message = `Scanning ${p.name}... hold position.`; s.messageT = 2;
  audio.scan();
}

function tryLandOrMineOrDock() {
  const s = world.state; const ship = s.ship;
  const outpost = world.nearestOutpost(90);
  if (outpost && !ship.landed) {
    // dock
    const earned = ship.crystals * 45 + ship.scrap * 8;
    s.score += earned;
    const fuelBefore = ship.fuel;
    ship.fuel = SHIP.fuelMax;
    ship.hull = Math.min(SHIP.hullMax, ship.hull + 35);
    if (ship.crystals > 0 || ship.scrap > 0) {
      s.log.unshift({text:`Docked at ${outpost.name}. Sold cargo for ${earned} credits.`, tone:'good', age:0});
      s.message = `${outpost.name}: refueled, repaired, cargo sold (+${earned}).`;
      ship.crystals = 0; ship.scrap = 0;
      audio.pickup();
    } else {
      s.message = `${outpost.name}: refueled and patched up.`;
      audio.pickup();
    }
    if (fuelBefore < 20) audio.warp();
    s.messageT = 3.5;
    ship.vx *= 0.2; ship.vy *= 0.2;
    return;
  }

  if (ship.landed) {
    const p = ship.landedOn;
    if (p && p.deposits > 0 && ship.crystals < ship.cargoMax) {
      if (ship.mining) { s.message = 'Mining in progress...'; s.messageT = 1; return; }
      ship.mining = p; ship.mineProgress = 0;
      s.message = `Deploying rover on ${p.name}...`; s.messageT = 1.8;
      audio.land();
      return;
    }
    // launch
    ship.landed = false;
    ship.mining = null; ship.mineProgress = 0;
    const p2 = ship.landedOn;
    ship.landedOn = null;
    ship.vx = Math.cos(ship.angle) * 40;
    ship.vy = Math.sin(ship.angle) * 40;
    ship.fuel = Math.max(0, ship.fuel - 1.5);
    s.message = p2 ? `Launched from ${p2.name}.` : 'Launched.';
    s.messageT = 1.8;
    audio.launch();
    burst(ship.x, ship.y, 10, '#ffd28a', 60, 0.4, 2);
    return;
  }

  const p = world.nearestPlanet(80);
  if (!p) { s.message = 'No planet close enough to land.'; s.messageT = 1.5; audio.error(); return; }
  if (!p.scanned) { s.message = `Scan ${p.name} first (E) before landing.`; s.messageT = 2.2; audio.error(); return; }
  // land
  ship.landed = true;
  ship.landedOn = p;
  ship.vx = 0; ship.vy = 0;
  ship.scanning = null; ship.scanProgress = 0;
  p.landed = true;
  ship.fuel = Math.max(0, ship.fuel - 0.8);
  s.message = `Landed on ${p.name}. Press F to mine, F again to launch.`;
  s.messageT = 3;
  audio.land();
  burst(ship.x, ship.y, 12, p.color, 50, 0.5, 2.5);
}

function tryRefuelOrRepair() {
  const s = world.state; const ship = s.ship;
  const d = world.nearestDerelict(80);
  if (d) {
    d.looted = true;
    ship.fuel = clamp(ship.fuel + d.loot, 0, SHIP.fuelMax);
    ship.scrap = Math.min(ship.cargoMax, ship.scrap + d.crystals);
    ship.hull = clamp(ship.hull + 10, 0, SHIP.hullMax);
    s.score += 40;
    s.message = `Salvaged ${d.name}: +${d.loot} fuel, +${d.crystals} scrap.`;
    s.messageT = 3;
    s.log.unshift({text:`Salvaged ${d.name}.`, tone:'good', age:0});
    audio.pickup();
    burst(d.x,d.y,14,'#9fffa8',60,0.6,2.2);
    return;
  }
  const a = world.nearestAnomaly(100);
  if (a && !a.sampled) {
    a.sampled = true;
    s.score += 120;
    s.stats.hazardsSurvived += 1;
    s.message = `Sampled ${a.name}. Data worth 120 credits.`;
    s.messageT = 3;
    s.log.unshift({text:`Anomaly sampled: ${a.name}.`, tone:'good', age:0});
    audio.scan();
    burst(a.x,a.y,20,'#c59cff',70,0.7,2.5);
    return;
  }
  s.message = 'No derelict or anomaly nearby to salvage/sample.'; s.messageT = 1.8; audio.error();
}

function tryBeacon() {
  const s = world.state; const ship = s.ship;
  if (!s.beaconRevealed) { s.message = `Chart ${Math.max(0, WORLD.beaconNeed - s.charted)} more worlds to reveal the beacon.`; s.messageT = 2.5; audio.error(); return; }
  const beaconPlanet = s.planets.find(p => p.beacon);
  if (!beaconPlanet) return;
  const d = dist(ship.x, ship.y, beaconPlanet.x, beaconPlanet.y);
  if (d > beaconPlanet.r + 120) { s.message = 'Travel to Auralis Prime to ignite the beacon.'; s.messageT = 2; audio.error(); return; }
  if (!ship.landed || ship.landedOn !== beaconPlanet) { s.message = 'Land on Auralis Prime, then press Q to ignite.'; s.messageT = 2.2; audio.error(); return; }
  if (s.charted < WORLD.beaconNeed) { s.message = `Need ${WORLD.beaconNeed} charted worlds.`; s.messageT = 2; audio.error(); return; }
  s.beaconAwake = true;
  s.score += 500;
  audio.beacon();
  burst(beaconPlanet.x, beaconPlanet.y, 60, '#fff0a8', 140, 1.4, 3);
  burst(beaconPlanet.x, beaconPlanet.y, 40, '#b58cff', 100, 1.2, 2.5);
  endRun(true, 'The First Beacon woke. Its signal maps the Reach for every traveler after you.');
}

function mapPick() {
  const s = world.state;
  const mx = input.mouse.x, my = input.mouse.y;
  // map area
  const size = Math.min(W,H) * 0.72;
  const ox = (W-size)/2, oy = (H-size)/2;
  const scale = (size*0.45) / WORLD.radius;
  const cx = ox + size/2, cy = oy + size/2;
  const best = {d: 18, text:null};
  function consider(x,y,text){ const sx=cx+x*scale, sy=cy+y*scale; const d=Math.hypot(mx-sx,my-sy); if(d<best.d){best.d=d; best.text=text;} }
  for (const p of s.planets) {
    const known = p.scanned || p.surveyed || (p.beacon && s.beaconRevealed);
    consider(p.x,p.y, known ? `${p.name} (${p.biome})${p.surveyed?' surveyed':''}${p.scanned?' scanned':''}` : 'Uncharted signal');
  }
  for (const o of s.outposts) consider(o.x,o.y, `${o.name} (outpost)`);
  for (const d of s.derelicts) if(!d.looted) consider(d.x,d.y, `${d.name} (derelict)`);
  return best.text;
}

function worldToScreen(x,y) {
  return { x: (x - cam.x) * viewScale + canvas.width/2, y: (y - cam.y) * viewScale + canvas.height/2 };
}

function draw() {
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0,0,canvas.width,canvas.height);

  // camera transform
  ctx.translate(canvas.width/2, canvas.height/2);
  ctx.scale(viewScale, viewScale);
  ctx.translate(-cam.x, -cam.y);

  drawBackground();
  drawOrbitGuides();
  drawAnomalies();
  drawDerelicts();
  drawOutposts();
  drawAsteroids();
  drawPlanets();
  drawParticles();
  drawShip();
  drawTargetHints();

  ctx.restore();

  // UI in screen space
  ctx.save();
  ctx.setTransform(viewScale,0,0,viewScale,viewX,viewY);
  drawHUD();
  if (mapOpen) drawMap();
  drawMessages();
  if (screen === 'title') drawTitle();
  else if (screen === 'pause') drawPause();
  else if (screen === 'over' || screen === 'win') drawEnd();
  ctx.restore();
}

function drawBackground() {
  // parallax stars
  const s = world.state;
  const px = cam.x, py = cam.y;
  // nebula clouds
  for (let i=0;i<5;i++) {
    const nx = ((i*1373)%4000 - 2000) + px*0.05;
    const ny = ((i*937)%3000 - 1500) + py*0.05;
    const g = ctx.createRadialGradient(nx,ny,40,nx,ny,520+i*90);
    const col = [PALETTE.nebulaA, PALETTE.nebulaB, PALETTE.nebulaC, '#1a3a2a', '#3a1a2a'][i%5];
    g.addColorStop(0, col+'cc');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - W/2-200, py - H/2-200, W+400, H+400);
  }
  // stars in layers
  for (const st of s.stars) {
    const tw = 0.6 + 0.4*Math.sin(s.time*st.tw + st.x*0.01);
    const a = st.a * tw;
    const sx = st.x + px*0.02*(st.s*0.1);
    const sy = st.y + py*0.02*(st.s*0.1);
    // cull
    if (sx < px - W || sx > px + W || sy < py - H || sy > py + H) continue;
    ctx.fillStyle = `rgba(220,235,255,${a.toFixed(3)})`;
    ctx.fillRect(sx, sy, st.s, st.s);
  }
  // sector boundary
  ctx.strokeStyle = 'rgba(120,170,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0,0,WORLD.radius,0,TAU); ctx.stroke();
  ctx.strokeStyle = 'rgba(120,170,255,0.06)';
  ctx.setLineDash([12,14]);
  ctx.beginPath(); ctx.arc(0,0,WORLD.radius*0.66,0,TAU); ctx.stroke();
  ctx.setLineDash([]);
}

function drawOrbitGuides() {
  const ship = world.state.ship;
  const near = world.nearestPlanet(300);
  if (near && !near.scanned) {
    ctx.strokeStyle = 'rgba(122,215,255,0.18)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6,8]);
    ctx.beginPath(); ctx.arc(near.x, near.y, near.r + 120, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  }
  // soft gravity hint
  if (near) {
    const d = dist(ship.x,ship.y,near.x,near.y);
    if (d < near.r + 260) {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(near.x,near.y,near.r+28,0,TAU); ctx.stroke();
    }
  }
}

function drawPlanets() {
  const s = world.state;
  for (const p of s.planets) {
    const known = p.scanned || p.surveyed || (p.beacon && s.beaconRevealed);
    // beacon glow
    if (p.beacon && s.beaconRevealed) {
      const pulse = 0.5 + 0.5*Math.sin(s.time*2);
      const g = ctx.createRadialGradient(p.x,p.y,p.r*0.5,p.x,p.y,p.r*3.2);
      g.addColorStop(0, `rgba(255,240,170,${0.18+0.12*pulse})`);
      g.addColorStop(1, 'rgba(255,240,170,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r*3.2,0,TAU); ctx.fill();
    }
    // planet body
    const g = ctx.createRadialGradient(p.x - p.r*0.35, p.y - p.r*0.35, p.r*0.2, p.x, p.y, p.r);
    g.addColorStop(0, lighten(p.color, 0.35));
    g.addColorStop(0.7, p.color);
    g.addColorStop(1, shade(p.color, 0.45));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,TAU); ctx.fill();

    // surface details
    ctx.save();
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,TAU); ctx.clip();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = shade(p.color,0.6);
    for (let i=0;i<5;i++) {
      const a = (i/5)*TAU + p.id*0.3;
      const rr = p.r*(0.2 + (i%3)*0.12);
      ctx.beginPath();
      ctx.ellipse(p.x + Math.cos(a)*p.r*0.35, p.y + Math.sin(a)*p.r*0.25, rr, rr*0.45, a, 0, TAU);
      ctx.fill();
    }
    if (p.biome === 'gas') {
      ctx.globalAlpha = 0.22; ctx.strokeStyle = '#fff'; ctx.lineWidth = p.r*0.12;
      for(let i=-2;i<=2;i++){ ctx.beginPath(); ctx.ellipse(p.x,p.y+i*p.r*0.22,p.r*0.95,p.r*0.22,0,0,TAU); ctx.stroke(); }
    }
    if (p.biome === 'crystal') {
      ctx.globalAlpha = 0.25; ctx.strokeStyle = '#f6e6ff'; ctx.lineWidth = 2;
      for(let i=0;i<6;i++){ const a=i/6*TAU; ctx.beginPath(); ctx.moveTo(p.x+Math.cos(a)*p.r*0.2,p.y+Math.sin(a)*p.r*0.2); ctx.lineTo(p.x+Math.cos(a)*p.r*0.9,p.y+Math.sin(a)*p.r*0.9); ctx.stroke(); }
    }
    ctx.restore();

    // atmosphere rim
    ctx.strokeStyle = lighten(p.color,0.2)+'88';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r+1, -Math.PI*0.8, -Math.PI*0.2); ctx.stroke();

    // rings
    if (p.hasRings) {
      ctx.strokeStyle = 'rgba(255,230,190,0.35)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(p.x,p.y,p.r*1.8,p.r*0.55,-0.35,0,TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(p.x,p.y,p.r*2.1,p.r*0.65,-0.35,0,TAU); ctx.stroke();
    }

    // selection / labels
    const d = dist(s.ship.x,s.ship.y,p.x,p.y);
    if (known || d < p.r + 320) {
      ctx.fillStyle = known ? 'rgba(233,242,255,0.9)' : 'rgba(233,242,255,0.35)';
      ctx.font = `12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(known ? p.name : 'unknown signal', p.x, p.y - p.r - 12);
      if (known) {
        ctx.fillStyle = 'rgba(160,190,230,0.8)';
        ctx.font = `10px ${FONT}`;
        const tags = [];
        if (p.scanned) tags.push('scanned');
        if (p.surveyed) tags.push('surveyed');
        if (p.beacon) tags.push(s.beaconAwake ? 'beacon awake' : 'beacon');
        if (tags.length) ctx.fillText(tags.join(' • '), p.x, p.y - p.r - 1);
      }
    }

    // scanned ring
    if (p.scanned) {
      ctx.strokeStyle = 'rgba(122,215,255,0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r+10,0,TAU); ctx.stroke();
    }
    if (p.beacon && s.beaconRevealed) {
      ctx.strokeStyle = `rgba(255,225,120,${0.4+0.3*Math.sin(s.time*3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r+18, s.time, s.time+TAU*0.7); ctx.stroke();
    }
  }
}

function drawOutposts() {
  for (const o of world.state.outposts) {
    const g = ctx.createRadialGradient(o.x,o.y,2,o.x,o.y,o.r+20);
    g.addColorStop(0,'rgba(124,244,214,0.25)'); g.addColorStop(1,'rgba(124,244,214,0)');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(o.x,o.y,o.r+20,0,TAU); ctx.fill();
    ctx.save();
    ctx.translate(o.x,o.y);
    ctx.rotate(world.state.time*0.4);
    ctx.strokeStyle = '#7cf4d6'; ctx.lineWidth = 2;
    ctx.strokeRect(-14,-14,28,28);
    ctx.rotate(Math.PI/4); ctx.strokeRect(-10,-10,20,20);
    ctx.restore();
    ctx.fillStyle = '#9fffe8'; ctx.beginPath(); ctx.arc(o.x,o.y,4,0,TAU); ctx.fill();
    ctx.fillStyle = 'rgba(200,255,240,0.8)'; ctx.font=`10px ${FONT}`; ctx.textAlign='center';
    ctx.fillText(o.name, o.x, o.y - 24);
  }
}

function drawDerelicts() {
  for (const d of world.state.derelicts) {
    if (d.looted) continue;
    ctx.save(); ctx.translate(d.x,d.y); ctx.rotate(d.x*0.01 + world.state.time*0.2);
    ctx.strokeStyle = '#a8b7d8'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.moveTo(-16,-6); ctx.lineTo(10,-10); ctx.lineTo(18,6); ctx.lineTo(-8,14); ctx.closePath(); ctx.stroke();
    ctx.strokeStyle='rgba(255,150,120,0.5)'; ctx.beginPath(); ctx.moveTo(-6,2); ctx.lineTo(8,8); ctx.stroke();
    ctx.restore();
    ctx.fillStyle='rgba(200,210,230,0.6)'; ctx.font=`10px ${FONT}`; ctx.textAlign='center';
    ctx.fillText('derelict', d.x, d.y-18);
  }
}

function drawAnomalies() {
  for (const a of world.state.anomalies) {
    const pulse = 0.5 + 0.5*Math.sin(a.pulse);
    const g = ctx.createRadialGradient(a.x,a.y,2,a.x,a.y,a.r+25);
    g.addColorStop(0,`rgba(181,140,255,${0.25+0.15*pulse})`);
    g.addColorStop(1,'rgba(181,140,255,0)');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(a.x,a.y,a.r+25,0,TAU); ctx.fill();
    ctx.strokeStyle=`rgba(210,170,255,${0.35+0.2*pulse})`; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.arc(a.x,a.y,a.r*0.6 + pulse*10,0,TAU); ctx.stroke();
    ctx.save(); ctx.translate(a.x,a.y); ctx.rotate(a.pulse*0.8);
    for(let i=0;i<3;i++){ ctx.rotate(TAU/3); ctx.beginPath(); ctx.moveTo(10,0); ctx.lineTo(a.r,0); ctx.stroke(); }
    ctx.restore();
    if (!a.sampled) { ctx.fillStyle='rgba(220,190,255,0.65)'; ctx.font=`10px ${FONT}`; ctx.textAlign='center'; ctx.fillText(a.name, a.x, a.y-a.r-10); }
  }
}

function drawAsteroids() {
  for (const a of world.state.asteroids) {
    if (!a.alive) continue;
    // cull
    if (Math.abs(a.x-cam.x) > W && Math.abs(a.y-cam.y) > H) continue;
    ctx.save(); ctx.translate(a.x,a.y); ctx.rotate(a.rot);
    ctx.fillStyle = '#6a6f7d';
    ctx.strokeStyle = '#9aa2b4';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(a.verts[0].x, a.verts[0].y);
    for (let i=1;i<a.verts.length;i++) ctx.lineTo(a.verts[i].x,a.verts[i].y);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,0.08)';
    ctx.beginPath(); ctx.arc(-a.r*0.2,-a.r*0.2,a.r*0.25,0,TAU); ctx.fill();
    ctx.restore();
  }
}

function drawParticles() {
  for (const p of world.state.particles) {
    const a = clamp(p.life/p.max,0,1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x-p.size/2, p.y-p.size/2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
}

function drawShip() {
  const s = world.state;
  const ship = s.ship;
  if (ship.dead) return;
  // scan beam
  if (ship.scanning) {
    const t = ship.scanning;
    const prog = clamp(ship.scanProgress / WORLD.scanTime, 0, 1);
    ctx.strokeStyle = `rgba(122,215,255,${0.15+0.2*Math.sin(s.time*8)})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ship.x,ship.y); ctx.lineTo(t.x,t.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(122,215,255,0.35)';
    ctx.beginPath(); ctx.arc(t.x,t.y,t.r+20 + Math.sin(s.time*4)*4, -Math.PI/2, -Math.PI/2 + TAU*prog); ctx.stroke();
  }
  // mining beam / rover
  if (ship.mining && ship.landed) {
    const p = ship.mining;
    ctx.strokeStyle = `rgba(213,179,255,${0.2+Math.random()*0.2})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ship.x,ship.y); ctx.lineTo(ship.x + (Math.random()-0.5)*18, ship.y+18); ctx.stroke();
    // rover
    const rx = ship.x + 18 + Math.sin(s.time*2)*4;
    const ry = ship.y + 10;
    ctx.fillStyle = '#cfd8ea';
    ctx.fillRect(rx-5, ry-3, 10, 6);
    ctx.fillStyle = '#7cf4d6';
    ctx.fillRect(rx-2, ry-5, 4, 3);
    ctx.fillStyle = '#555';
    ctx.fillRect(rx-6, ry+2, 3, 3); ctx.fillRect(rx+3, ry+2, 3,3);
  }
  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle);
  // thrust flame
  if (ship.thrusting && !ship.landed) {
    const flick = 8 + Math.random()*10;
    ctx.fillStyle = '#ffcc6a';
    ctx.beginPath(); ctx.moveTo(-12, -4); ctx.lineTo(-12-flick, 0); ctx.lineTo(-12, 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9fe7ff';
    ctx.beginPath(); ctx.moveTo(-11, -2); ctx.lineTo(-11-flick*0.6, 0); ctx.lineTo(-11, 2); ctx.closePath(); ctx.fill();
  }
  // body
  const blink = ship.invuln > 0 && Math.floor(s.time*18)%2===0;
  ctx.globalAlpha = blink ? 0.35 : 1;
  ctx.fillStyle = '#dce8f7';
  ctx.strokeStyle = '#7cf4d6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(16,0); ctx.lineTo(-10,-9); ctx.lineTo(-6,0); ctx.lineTo(-10,9); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#5aa7c7';
  ctx.beginPath(); ctx.ellipse(2,0,5,3,0,0,TAU); ctx.fill();
  // wings
  ctx.strokeStyle = '#8fb4d8';
  ctx.beginPath(); ctx.moveTo(-4,-6); ctx.lineTo(-12,-14); ctx.lineTo(-8,-5); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-4,6); ctx.lineTo(-12,14); ctx.lineTo(-8,5); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();

  // landed indicator
  if (ship.landed) {
    ctx.fillStyle = 'rgba(124,244,214,0.7)';
    ctx.font = `10px ${FONT}`; ctx.textAlign='center';
    ctx.fillText('LANDED', ship.x, ship.y + 22);
  }
}

function drawTargetHints() {
  const s = world.state;
  const ship = s.ship;
  const p = world.nearestPlanet(280);
  if (p && !ship.landed) {
    const d = dist(ship.x,ship.y,p.x,p.y) - p.r;
    if (d < 260) {
      ctx.strokeStyle = p.scanned ? 'rgba(125,255,160,0.18)' : 'rgba(122,215,255,0.18)';
      ctx.setLineDash([4,6]);
      ctx.beginPath(); ctx.moveTo(ship.x,ship.y);
      const a = Math.atan2(p.y-ship.y, p.x-ship.x);
      ctx.lineTo(ship.x + Math.cos(a)*40, ship.y + Math.sin(a)*40);
      ctx.stroke(); ctx.setLineDash([]);
    }
  }
  // beacon marker
  const b = s.planets.find(x=>x.beacon);
  if (b && s.beaconRevealed && !s.beaconAwake) {
    const a = Math.atan2(b.y-ship.y, b.x-ship.x);
    const d = dist(ship.x,ship.y,b.x,b.y);
    if (d > 350) {
      const r = 140;
      const x = ship.x + Math.cos(a)*r;
      const y = ship.y + Math.sin(a)*r;
      ctx.save(); ctx.translate(x,y); ctx.rotate(a);
      ctx.fillStyle = 'rgba(255,225,120,0.8)';
      ctx.beginPath(); ctx.moveTo(10,0); ctx.lineTo(-8,-6); ctx.lineTo(-4,0); ctx.lineTo(-8,6); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(255,225,120,0.8)'; ctx.font=`10px ${FONT}`; ctx.textAlign='center';
      ctx.fillText(`Auralis Prime ${Math.floor(d)}u`, x, y-12);
    }
  }
}

function drawHUD() {
  const s = world.state;
  const ship = s.ship;
  // top bar
  ctx.fillStyle = 'rgba(8,14,26,0.55)';
  ctx.fillRect(16,14, W-32, 62);
  ctx.strokeStyle = PALETTE.panelLine;
  ctx.strokeRect(16,14, W-32, 62);

  // bars
  drawBar(34, 28, 190, 12, ship.fuel/SHIP.fuelMax, PALETTE.fuel, 'FUEL');
  drawBar(34, 48, 190, 12, ship.hull/SHIP.hullMax, PALETTE.hull, 'HULL');
  drawBar(244, 28, 150, 12, clamp(ship.crystals/ship.cargoMax,0,1), PALETTE.crystal, 'CARGO');

  // stats
  ctx.fillStyle = PALETTE.ui; ctx.font = `14px ${FONT}`; ctx.textAlign='left';
  ctx.fillText(`Crystals ${ship.crystals}/${ship.cargoMax}`, 410, 33);
  ctx.fillText(`Scrap ${ship.scrap}`, 410, 53);
  ctx.fillText(`Charted ${s.charted}/${WORLD.planetCount}`, 520, 33);
  ctx.fillText(`Surveyed ${s.surveyed}`, 520, 53);

  ctx.textAlign='center';
  ctx.fillStyle = PALETTE.accent2;
  ctx.font = `bold 16px ${FONT}`;
  ctx.fillText('STELLAR WAKE', W/2, 34);
  ctx.fillStyle = PALETTE.uiDim; ctx.font=`12px ${FONT}`;
  ctx.fillText(`Day ${Math.floor(s.day)+1}/${s.daysLimit}   Score ${scoreTotal()}`, W/2, 54);

  ctx.textAlign='right';
  ctx.fillStyle = PALETTE.ui;
  ctx.font = `13px ${FONT}`;
  ctx.fillText(`Best ${best}`, W-34, 33);
  ctx.fillStyle = PALETTE.uiDim;
  ctx.fillText(mapOpen ? 'TAB: close map' : 'TAB: star map', W-34, 53);

  // objective panel
  ctx.fillStyle = 'rgba(8,14,26,0.55)';
  ctx.fillRect(16, H-112, 430, 96);
  ctx.strokeStyle = PALETTE.panelLine; ctx.strokeRect(16, H-112, 430, 96);
  ctx.fillStyle = PALETTE.accent; ctx.font = `bold 13px ${FONT}`; ctx.textAlign='left';
  ctx.fillText('MISSION', 28, H-92);
  ctx.fillStyle = PALETTE.ui; ctx.font = `13px ${FONT}`;
  wrapText(s.objective, 28, H-72, 405, 18);
  ctx.fillStyle = PALETTE.uiDim; ctx.font = `12px ${FONT}`;
  ctx.fillText('WASD/Arrows fly  Shift boost  Space brake  E scan  F land/mine/dock', 28, H-28);

  // minimap
  drawMiniMap();

  // log panel
  ctx.fillStyle = 'rgba(8,14,26,0.5)';
  ctx.fillRect(W-356, H-168, 340, 152);
  ctx.strokeStyle = PALETTE.panelLine; ctx.strokeRect(W-356, H-168, 340, 152);
  ctx.fillStyle = PALETTE.accent; ctx.font='bold 13px '+FONT; ctx.textAlign='left';
  ctx.fillText('SHIP LOG', W-342, H-148);
  ctx.font = '12px '+FONT;
  const logs = s.log.slice(0,7);
  for (let i=0;i<logs.length;i++) {
    const l = logs[i];
    ctx.fillStyle = l.tone==='good' ? '#a9ffd0' : l.tone==='bad' ? '#ffb0b8' : '#c7d8ef';
    ctx.fillText(trunc(l.text, 46), W-342, H-126 + i*17);
  }

  // controls hint right top
  ctx.textAlign='right'; ctx.fillStyle = PALETTE.uiDim; ctx.font='12px '+FONT;
  ctx.fillText('R salvage/sample  Q ignite beacon  M mute', W-34, 88);
}

function drawBar(x,y,w,h,ratio,color,label) {
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x,y,w,h);
  ctx.fillStyle = color; ctx.fillRect(x,y,w*clamp(ratio,0,1),h);
  ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.strokeRect(x,y,w,h);
  ctx.fillStyle = PALETTE.uiDim; ctx.font = `10px ${FONT}`; ctx.textAlign='left';
  ctx.fillText(label, x, y-2);
}

function drawMessages() {
  const s = world.state;
  if (s.messageT > 0 && s.message) {
    const a = clamp(s.messageT, 0, 1);
    ctx.globalAlpha = 0.2 + 0.8*a;
    ctx.font = `16px ${FONT}`;
    const tw = ctx.measureText(s.message).width;
    const x = W/2 - tw/2 - 18;
    ctx.fillStyle = 'rgba(8,14,26,0.72)';
    ctx.fillRect(x, 92, tw+36, 34);
    ctx.strokeStyle = PALETTE.panelLine; ctx.strokeRect(x, 92, tw+36, 34);
    ctx.fillStyle = PALETTE.ui; ctx.textAlign='center';
    ctx.fillText(s.message, W/2, 114);
    ctx.globalAlpha = 1;
  }

  // context prompt
  const ship = s.ship;
  let prompt = null;
  if (!s.gameOver && screen==='play') {
    if (ship.scanning) prompt = `Scanning ${ship.scanning.name}... ${Math.floor(clamp(ship.scanProgress/WORLD.scanTime,0,1)*100)}%`;
    else if (ship.landed && ship.mining) prompt = `Mining ${ship.mining.name}... ${Math.floor(clamp(ship.mineProgress/WORLD.mineTime,0,1)*100)}%`;
    else if (ship.landed) {
      const p = ship.landedOn;
      if (p && p.deposits > 0 && ship.crystals < ship.cargoMax) prompt = `F: mine ${p.mineral} (${p.deposits} left)   F again: launch`;
      else prompt = 'F: launch';
      if (p && p.beacon && s.beaconRevealed && !s.beaconAwake) prompt = 'Q: IGNITE FIRST BEACON   F: launch';
    } else {
      const out = world.nearestOutpost(90);
      const der = world.nearestDerelict(80);
      const an = world.nearestAnomaly(100);
      const p = world.nearestPlanet(120);
      if (out) prompt = `F: dock at ${out.name} (refuel/repair/sell)`;
      else if (der) prompt = `R: salvage ${der.name}`;
      else if (an && !an.sampled) prompt = `R: sample ${an.name}`;
      else if (p && !p.scanned) prompt = `E: scan ${p.name}`;
      else if (p && p.scanned) prompt = `F: land on ${p.name}`;
    }
  }
  if (prompt) {
    ctx.font = `15px ${FONT}`; ctx.textAlign='center';
    const tw = ctx.measureText(prompt).width;
    ctx.fillStyle = 'rgba(8,14,26,0.72)';
    ctx.fillRect(W/2-tw/2-16, H-154, tw+32, 30);
    ctx.strokeStyle = 'rgba(124,244,214,0.35)'; ctx.strokeRect(W/2-tw/2-16, H-154, tw+32, 30);
    ctx.fillStyle = '#dfffea';
    ctx.fillText(prompt, W/2, H-134);
  }
}

function drawMiniMap() {
  const s = world.state;
  const size = 150;
  const x = W - size - 20;
  const y = 96;
  ctx.fillStyle = 'rgba(8,14,26,0.5)';
  ctx.fillRect(x,y,size,size);
  ctx.strokeStyle = PALETTE.panelLine; ctx.strokeRect(x,y,size,size);
  const cx = x + size/2, cy = y + size/2;
  const scale = (size*0.45) / WORLD.radius;
  ctx.strokeStyle = 'rgba(120,170,255,0.12)';
  ctx.beginPath(); ctx.arc(cx,cy,WORLD.radius*scale,0,TAU); ctx.stroke();
  for (const p of s.planets) {
    const known = p.scanned || p.surveyed || (p.beacon && s.beaconRevealed);
    if (!known && dist(s.ship.x,s.ship.y,p.x,p.y) > 900) continue;
    ctx.fillStyle = known ? p.color : 'rgba(130,150,180,0.35)';
    ctx.fillRect(cx+p.x*scale-1.5, cy+p.y*scale-1.5, 3,3);
  }
  for (const o of s.outposts) { ctx.fillStyle='#7cf4d6'; ctx.fillRect(cx+o.x*scale-1.5,cy+o.y*scale-1.5,3,3); }
  const b = s.planets.find(p=>p.beacon);
  if (b && s.beaconRevealed) { ctx.strokeStyle='#ffe07a'; ctx.strokeRect(cx+b.x*scale-3,cy+b.y*scale-3,6,6); }
  ctx.fillStyle='#fff'; ctx.fillRect(cx+s.ship.x*scale-2, cy+s.ship.y*scale-2,4,4);
  ctx.fillStyle=PALETTE.uiDim; ctx.font='10px '+FONT; ctx.textAlign='left';
  ctx.fillText('RADAR', x+6, y+12);
}

function drawMap() {
  const s = world.state;
  const size = Math.min(W,H) * 0.74;
  const ox = (W-size)/2, oy = (H-size)/2;
  ctx.fillStyle = 'rgba(4,8,16,0.88)';
  ctx.fillRect(ox, oy, size, size);
  ctx.strokeStyle = 'rgba(120,180,255,0.35)'; ctx.lineWidth=2;
  ctx.strokeRect(ox, oy, size, size);
  ctx.fillStyle = PALETTE.accent; ctx.font = `bold 18px ${FONT}`; ctx.textAlign='left';
  ctx.fillText('EMBER REACH CHART', ox+18, oy+30);
  ctx.fillStyle = PALETTE.uiDim; ctx.font=`12px ${FONT}`;
  ctx.fillText('Click a marker for details. TAB to close.', ox+18, oy+50);

  const cx = ox + size/2;
  const cy = oy + size/2 + 10;
  const scale = (size*0.43) / WORLD.radius;
  // rings
  ctx.strokeStyle = 'rgba(120,170,255,0.12)'; ctx.lineWidth=1;
  ctx.beginPath(); ctx.arc(cx,cy,WORLD.radius*scale,0,TAU); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx,cy,WORLD.radius*0.66*scale,0,TAU); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx,cy,WORLD.radius*0.33*scale,0,TAU); ctx.stroke();

  // anomalies/outposts/derelicts
  for (const a of s.anomalies) {
    ctx.fillStyle = a.sampled ? 'rgba(181,140,255,0.25)' : 'rgba(181,140,255,0.75)';
    ctx.fillRect(cx+a.x*scale-2, cy+a.y*scale-2, 4,4);
  }
  for (const o of s.outposts) {
    ctx.fillStyle = '#7cf4d6';
    ctx.fillRect(cx+o.x*scale-3, cy+o.y*scale-3, 6,6);
  }
  for (const d of s.derelicts) {
    if (d.looted) continue;
    ctx.fillStyle = '#d0d8ea';
    ctx.beginPath(); ctx.arc(cx+d.x*scale, cy+d.y*scale, 2.5, 0, TAU); ctx.fill();
  }
  // planets
  for (const p of s.planets) {
    const known = p.scanned || p.surveyed || (p.beacon && s.beaconRevealed);
    const x = cx + p.x*scale;
    const y = cy + p.y*scale;
    ctx.fillStyle = known ? p.color : 'rgba(120,140,170,0.35)';
    ctx.beginPath(); ctx.arc(x,y, Math.max(3, p.r*scale*0.35), 0, TAU); ctx.fill();
    if (p.beacon && s.beaconRevealed) {
      ctx.strokeStyle = '#ffe07a'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.arc(x,y,6+Math.sin(s.time*3)*1.5,0,TAU); ctx.stroke();
    }
    if (known) {
      ctx.fillStyle = 'rgba(230,240,255,0.8)'; ctx.font='10px '+FONT; ctx.textAlign='left';
      ctx.fillText(p.name, x+5, y-5);
    }
  }
  // ship
  const sx = cx + s.ship.x*scale;
  const sy = cy + s.ship.y*scale;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(sx,sy,3.5,0,TAU); ctx.fill();
  ctx.strokeStyle = '#7cf4d6'; ctx.beginPath(); ctx.moveTo(sx,sy); ctx.lineTo(sx+Math.cos(s.ship.angle)*10, sy+Math.sin(s.ship.angle)*10); ctx.stroke();
  ctx.fillStyle = PALETTE.uiDim; ctx.font='11px '+FONT; ctx.textAlign='center'; ctx.fillText('Kestrel', sx, sy+14);

  // legend
  const lx = ox + size - 210, ly = oy + 26;
  ctx.textAlign='left'; ctx.font='12px '+FONT;
  const legend = [['#7cf4d6','Outpost'],['#d0d8ea','Derelict'],['#b58cff','Anomaly'],['#ffe07a','First Beacon']];
  for (let i=0;i<legend.length;i++){ ctx.fillStyle=legend[i][0]; ctx.fillRect(lx, ly+i*18, 8,8); ctx.fillStyle=PALETTE.uiDim; ctx.fillText(legend[i][1], lx+14, ly+i*18+8); }
}

function wrapText(text, x, y, maxW, lineH) {
  const words = String(text).split(' ');
  let line = '';
  let yy = y;
  for (let i=0;i<words.length;i++) {
    const test = line ? line + ' ' + words[i] : words[i];
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, yy); line = words[i]; yy += lineH; }
    else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}
function trunc(s,n){ return s.length>n ? s.slice(0,n-1)+'…' : s; }
function shade(hex, amt) { return mix(hex, '#000000', amt); }
function lighten(hex, amt) { return mix(hex, '#ffffff', amt); }
function mix(hex, hex2, amt) {
  const a = parseHex(hex), b = parseHex(hex2);
  const c = a.map((v,i)=>Math.round(v + (b[i]-v)*amt));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function parseHex(h) {
  h = h.replace('#','');
  if (h.length===3) h = h.split('').map(x=>x+x).join('');
  return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];
}

function drawTitle() {
  const s = world.state;
  ctx.fillStyle = 'rgba(3,6,14,0.45)'; ctx.fillRect(0,0,W,H);
  // decorative ship silhouette
  ctx.save(); ctx.translate(W/2, H/2 + 40); ctx.globalAlpha=0.1; ctx.scale(8,8);
  ctx.fillStyle='#9fd8ff'; ctx.beginPath(); ctx.moveTo(16,0); ctx.lineTo(-10,-9); ctx.lineTo(-6,0); ctx.lineTo(-10,9); ctx.closePath(); ctx.fill();
  ctx.restore(); ctx.globalAlpha=1;

  ctx.textAlign='center';
  ctx.fillStyle = '#bde7ff'; ctx.font = `bold 72px ${FONT}`;
  ctx.fillText('STELLAR WAKE', W/2, 190);
  ctx.fillStyle = '#7cf4d6'; ctx.font = `20px ${FONT}`;
  ctx.fillText('Chart the Ember Reach. Wake the First Beacon.', W/2, 230);

  const lines = [
    'Fly a survey skiff across a hand-crafted procedural sector.',
    'Scan planets before you commit fuel. Land to mine crystals with your rover.',
    'Sell cargo at outposts, salvage derelicts, and brave anomalies.',
    'Chart 10 worlds to reveal Auralis Prime, then ignite the First Beacon.'
  ];
  ctx.fillStyle = 'rgba(230,240,255,0.88)'; ctx.font = `17px ${FONT}`;
  for (let i=0;i<lines.length;i++) ctx.fillText(lines[i], W/2, 310 + i*30);

  const pulse = 0.6 + 0.4*Math.sin(performance.now()*0.004);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = PALETTE.accent2; ctx.font = `bold 24px ${FONT}`;
  ctx.fillText('Click or press Enter to launch', W/2, 500);
  ctx.globalAlpha = 1;
  ctx.fillStyle = PALETTE.uiDim; ctx.font = `14px ${FONT}`;
  ctx.fillText('Controls: WASD/Arrows move • Shift boost • Space brake • E scan • F land/mine/dock • R salvage/sample • Q beacon • TAB map • M mute', W/2, 560);
  ctx.fillText(`Seed ${s.seed}   Best ${best}`, W/2, 590);

  // top entries from "field notes"
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(W/2-220, 620, 440, 1);
  ctx.fillStyle = 'rgba(180,210,255,0.65)'; ctx.font=`13px ${FONT}`;
  ctx.fillText('A fuel-tension exploration run: every detour is a decision.', W/2, 650);
}

function drawPause() {
  ctx.fillStyle = 'rgba(2,5,12,0.55)'; ctx.fillRect(0,0,W,H);
  ctx.textAlign='center';
  ctx.fillStyle = '#eaf3ff'; ctx.font=`bold 54px ${FONT}`; ctx.fillText('PAUSED', W/2, H/2 - 20);
  ctx.fillStyle = PALETTE.uiDim; ctx.font=`20px ${FONT}`; ctx.fillText('Press Esc or Enter to resume', W/2, H/2 + 28);
}

function drawEnd() {
  const s = world.state;
  ctx.fillStyle = 'rgba(2,5,12,0.62)'; ctx.fillRect(0,0,W,H);
  ctx.textAlign='center';
  ctx.fillStyle = s.victory ? '#ffe38f' : '#ff9aa8';
  ctx.font = `bold 58px ${FONT}`;
  ctx.fillText(s.victory ? 'BEACON AWAKENED' : 'MISSION LOST', W/2, 180);
  ctx.fillStyle = PALETTE.ui; ctx.font = `20px ${FONT}`;
  wrapText(s.reason, W/2-320, 230, 640, 28);

  const total = scoreTotal();
  const stats = [
    `Final score: ${total}`,
    `Worlds charted: ${s.charted}/${WORLD.planetCount}   Surveyed: ${s.surveyed}`,
    `Crystals: ${s.crystals}   Samples: ${s.stats.samples}   Distance: ${Math.floor(s.stats.distance)}u`,
    `Day: ${Math.floor(s.day)+1}/${s.daysLimit}   Hull: ${Math.max(0,Math.floor(s.ship.hull))}%   Fuel: ${Math.max(0,Math.floor(s.ship.fuel))}%`,
    `Best score: ${best}`
  ];
  ctx.font = `18px ${FONT}`;
  for (let i=0;i<stats.length;i++) { ctx.fillStyle = i===0 ? PALETTE.accent2 : PALETTE.ui; ctx.fillText(stats[i], W/2, 330 + i*34); }

  ctx.fillStyle = PALETTE.uiDim; ctx.font=`15px ${FONT}`;
  ctx.fillText(s.victory ? 'You mapped the Ember Reach and left a light behind.' : 'Tip: scan nearby worlds early, mine/sell for fuel margin, and keep enough fuel to reach an outpost.', W/2, 530);
  ctx.fillStyle = PALETTE.accent2; ctx.font=`bold 22px ${FONT}`;
  ctx.fillText('Press Enter or click to fly again', W/2, 600);
}

function handleGlobalInput() {
  const clicked = input.takeClick();
  if (input.consumePressed('KeyM') && screen !== 'play') { audio.unlock(); const muted = audio.toggleMute(); world.state.message = muted ? 'Audio muted.' : 'Audio on.'; world.state.messageT = 1.2; }
  if (screen === 'title') {
    if (input.consumePressed('Enter') || clicked) { audio.unlock(); titleStart(); }
  } else if (screen === 'pause') {
    if (input.consumePressed('Enter') || input.consumePressed('Escape') || clicked) { screen='play'; announce('Resumed.'); }
  } else if (screen === 'over' || screen === 'win') {
    if (input.consumePressed('Enter') || clicked) { audio.unlock(); resetRun(((Math.random()*0xffffffff)>>>0)); }
  } else if (screen === 'play') {
    if (clicked) {
      audio.unlock();
      if (mapOpen) {
        const info = mapPick();
        if (info) { world.state.message = info; world.state.messageT = 3; audio.blip(); }
      }
    }
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  resizeIfNeeded();

  if (shot) {
    runShotMode(shot);
    return;
  }

  if (screen === 'play') {
    acc += dt;
    while (acc >= STEP) { handleGlobalInputForPlayStep(); update(STEP); acc -= STEP; }
  } else {
    handleGlobalInput();
  }
  draw();
}

function handleGlobalInputForPlayStep() {
  // handle global clicks/enter in play (pause toggle via Esc handled in update)
  handleGlobalInput();
}

let sizedW = 0, sizedH = 0;
function resizeIfNeeded() {
  if (canvas.width !== sizedW || canvas.height !== sizedH) { sizedW = canvas.width; sizedH = canvas.height; }
}

// --- shot mode ---
function runShotMode(name) {
  // deterministic staged scenes
  if (name === 'start') {
    setupShotStart();
  } else if (name === 'play') {
    setupShotPlay();
  } else if (name === 'end') {
    setupShotEnd();
  } else {
    setupShotStart();
  }
  draw();
  shotReadyPaints++;
  if (shotReadyPaints >= 2) window.__shotReady = true;
}

let shotSetup = false;
function setupShotStart() {
  if (shotSetup) return;
  shotSetup = true;
  world = createWorld(seed);
  cam.x = 0; cam.y = 0;
  screen = 'title';
}
function setupShotPlay() {
  if (shotSetup) return;
  shotSetup = true;
  world = createWorld(seed);
  screen = 'play';
  const s = world.state;
  const ship = s.ship;
  // simulate a nice mid-run
  simulateToInterestingState(s, ship, 28);
  cam.x = ship.x; cam.y = ship.y;
  s.message = 'Cinderis scanned. Brinefall has rich aurite deposits nearby.';
  s.messageT = 99;
  s.objective = 'Chart 10 worlds to reveal the First Beacon.';
}
function setupShotEnd() {
  if (shotSetup) return;
  shotSetup = true;
  world = createWorld(seed);
  screen = 'play';
  const s = world.state;
  const ship = s.ship;
  simulateToInterestingState(s, ship, 45);
  // force a dramatic end state
  s.beaconRevealed = true;
  const beacon = s.planets.find(p=>p.beacon);
  // place near beacon for victory screenshot
  if (beacon) {
    ship.x = beacon.x + beacon.r + 40;
    ship.y = beacon.y - 30;
    ship.landed = true;
    ship.landedOn = beacon;
    ship.vx = 0; ship.vy = 0;
    beacon.scanned = true;
    beacon.landed = true;
  }
  // mark enough charted
  let charted = 0;
  for (const p of s.planets) { if (charted < 11) { p.scanned = true; if (charted < 6) p.surveyed = true; charted++; } }
  world.syncCounts();
  s.beaconAwake = true;
  s.victory = true;
  s.gameOver = true;
  s.reason = 'The First Beacon woke. Its signal maps the Reach for every traveler after you.';
  s.score = 1240;
  ship.crystals = 5;
  ship.scrap = 3;
  ship.fuel = 34;
  ship.hull = 62;
  s.day = 31;
  s.stats.distance = 18420;
  s.stats.samples = 9;
  s.log.unshift({text:'Auralis Prime fully surveyed.', tone:'good', age:0});
  s.log.unshift({text:'Beacon ignition sequence complete.', tone:'good', age:0});
  s.log.unshift({text:'Sampled Singing Rift. Data worth 120 credits.', tone:'good', age:0});
  s.log.unshift({text:'Docked at Waystation Kilo. Sold cargo for 180 credits.', tone:'good', age:0});
  screen = 'win';
  cam.x = ship.x; cam.y = ship.y;
}

function simulateToInterestingState(s, ship, seconds) {
  // lightweight deterministic autopilot simulation for screenshot
  const rand = createRandom(seed ^ 0x9e3779b9);
  // place ship near starter planets
  ship.x = 120; ship.y = 120; ship.vx = 60; ship.vy = -20; ship.angle = -0.4;
  ship.fuel = 72; ship.hull = 84; ship.crystals = 3; ship.scrap = 1;
  s.day = 9; s.score = 260;
  // discover a few planets
  const names = ['Cinderis','Nyra','Brinefall','Kest','Vesper'];
  for (const p of s.planets) {
    if (names.includes(p.name)) { p.scanned = true; if (p.name!=='Vesper') { p.surveyed = true; p.deposits = Math.max(0,p.deposits-2); } }
  }
  // a derelict looted, one anomaly sampled
  if (s.derelicts[0]) s.derelicts[0].looted = true;
  if (s.anomalies[0]) s.anomalies[0].sampled = true;
  s.stats.distance = 6200;
  s.stats.samples = 5;
  s.stats.hazardsSurvived = 1;
  world.syncCounts();
  s.log.length = 0;
  s.log.push({text:'Salvaged Hollow Kite.', tone:'good', age:0});
  s.log.push({text:'Brinefall fully surveyed.', tone:'good', age:0});
  s.log.push({text:'Scanned Vesper: rock world, glimmer ore.', tone:'good', age:0});
  s.log.push({text:'Docked at Waystation Kilo. Sold cargo for 135 credits.', tone:'good', age:0});
  s.log.push({text:'Scan before you commit. Fuel is finite.', tone:'info', age:0});

  // run a bit of movement to scatter particles/positions naturally
  for (let i=0;i<seconds*60;i++) {
    const t = s.planets.find(p => !p.scanned && dist(ship.x,ship.y,p.x,p.y) < 1800) || s.planets[2];
    if (t) {
      const a = Math.atan2(t.y-ship.y, t.x-ship.x);
      let da = normalizeAngle(a - ship.angle);
      ship.angle += clamp(da, -0.05, 0.05);
      if (Math.abs(da) < 0.5) { ship.vx += Math.cos(ship.angle)*2.2; ship.vy += Math.sin(ship.angle)*2.2; }
    }
    ship.vx *= 0.992; ship.vy *= 0.992;
    const sp = Math.hypot(ship.vx,ship.vy); if (sp>180){ ship.vx=ship.vx/sp*180; ship.vy=ship.vy/sp*180; }
    ship.x += ship.vx/60; ship.y += ship.vy/60;
    for (const a of s.asteroids) a.rot += a.spin/60;
    for (const p of s.anomalies) p.pulse += 1/60;
  }
  // make sure not inside planet
  for (const p of s.planets) { const d=dist(ship.x,ship.y,p.x,p.y); if (d < p.r+60){ const nx=(ship.x-p.x)/(d||1), ny=(ship.y-p.y)/(d||1); ship.x=p.x+nx*(p.r+90); ship.y=p.y+ny*(p.r+90);} }
}

// Start loop
window.addEventListener('keydown', (e) => {
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
}, {passive:false});

requestAnimationFrame(frame);

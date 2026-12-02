import * as THREE from 'three';
import { buildVehicle, TYPES } from './catalog.js';
import { pushCircle, rectProbes } from '../core/physics.js';
import { clamp, damp, wrapAngle } from '../core/util.js';
import { onCarriageway, ROADS, BOUNDS } from '../world/plan.js';
import { canvasTex, cached } from '../core/textures.js';

/* ------------------------------------------------------------------ *
 * Your car: a VAZ-2107, the "семёрка", in cherry red (City 2.0).
 *
 *   W/S     gas / brake & reverse
 *   A/D     steer
 *   Shift   handbrake (with rear slip & tyre chirp)
 *   Space   horn
 *   B       car radio / cassette deck (5 Aktobe 2007 stations!)
 *   L       headlights (also auto-on at dusk/night)
 *   Q/Z/X   left / right indicator & hazard lights
 *   F       switch chase / driver's seat camera (with cabin acoustics)
 *   E       get in / get out
 * ------------------------------------------------------------------ */

const TOP_SPEED = 31;      // m/s (~110 km/h flat out in a семёрка)
const REVERSE = 5.5;
const THROTTLE = 3.25;
const BRAKE = 9.8;
const STEER_MAX = 0.6;
const PROBE_R = 0.18;
const GEARS_KMH = [0, 18, 38, 62, 88, 120];

function beamTex() {
  return cached('headlight-beam2', () => canvasTex(128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(1, h / w);
    const g = ctx.createRadialGradient(0, w * 0.14, 2, 0, 0, w * 0.46);
    g.addColorStop(0, 'rgba(255, 242, 200, 0.72)');
    g.addColorStop(0.42, 'rgba(255, 226, 165, 0.28)');
    g.addColorStop(0.82, 'rgba(255, 212, 142, 0.05)');
    g.addColorStop(1, 'rgba(255, 210, 140, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }));
}

export function createCar(game) {
  const type = TYPES.lada2107 ? 'lada2107' : 'car';
  const model = buildVehicle(type, { color: 0x7d1d27, seed: 7, plate: 'D 107 ATM', player: true });
  game.scene.add(model.group);
  model.group.visible = false;
  if (model.interior) model.interior.visible = false;

  // Headlight glow lenses + twin ground beam cones attached to the VAZ-2107
  const headGroup = new THREE.Group();
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2818 });
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex(), transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  for (const s of [-1, 1]) {
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.04), lensMat);
    lens.position.set(s * 0.56, 0.64, -model.length / 2 - 0.01);
    headGroup.add(lens);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.10, 0.04), tailMat);
    tail.position.set(s * 0.58, 0.66, model.length / 2 + 0.01);
    headGroup.add(tail);
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 13.5), beamMat);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(s * 0.72, 0.09, -model.length / 2 - 6.8);
    headGroup.add(beam);
  }
  headGroup.visible = false;
  model.group.add(headGroup);

  const car = {
    model,
    active: false,
    placed: false,
    pos: new THREE.Vector3(0, 0, 0),
    yaw: 0,
    speed: 0,
    steer: 0,
    length: model.length,
    width: model.width,
    cam: 'chase',
    lookYaw: 0,
    lookPitch: -0.08,
    lookIdle: 0,
    y: 0,
    pitch: 0,
    roll: 0,
    wheelAngle: 0,
    engine: null,
    gear: 1,
    lightsManual: null, // null = auto with night, true/false = manual override
    signal: 0,          // -1 left, 1 right, 2 hazards, 0 off
    blinkPhase: 0,
    skidCool: 0,
    bumpCool: 0,
    fastWarned: false,
    entries: 0,
    crosshair: false,
    collider: { kind: 'obb', cx: 1e5, cz: 1e5, hx: model.width / 2, hz: model.length / 2, cos: 1, sin: 0, top: model.height, bottom: -1 },
  };
  game.world.dynamic.push(car.collider);

  const camPos = new THREE.Vector3();
  const camTarget = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const probes = [];

  /* ---------- door interactable ---------- */
  game.world.ctx.interact({
    parent: model.group,
    x: -model.width / 2 - 0.1, y: 1.0, z: -0.1, w: 0.5, h: 1.2, d: 1.6,
    label: 'Get in the семёрка',
    enabled: () => car.placed && !car.active,
    action: () => enter(),
  });

  function fitsAt(x, z, yaw) {
    rectProbes(x, z, car.width / 2 + 0.25, car.length / 2 + 0.25, yaw, probes);
    for (const p of probes) {
      if (onCarriageway(p.x, p.z, 0.2)) return false;
      if (p.x < BOUNDS.x0 + 2 || p.x > BOUNDS.x1 - 2 || p.z < BOUNDS.z0 + 2 || p.z > BOUNDS.z1 - 2) return false;
      const near = game.world.colliders.near(p.x - 0.5, p.z - 0.5, p.x + 0.5, p.z + 0.5);
      const q = { x: p.x, z: p.z };
      for (const c of near) if (pushCircle(q, 0.25, c, 0, 0.3)) return false;
    }
    return true;
  }

  function nearestRoadYaw(x, z) {
    let best = null, bd = Infinity;
    for (const r of ROADS) {
      const d = r.axis === 'x' ? Math.abs(z - r.c) : Math.abs(x - r.c);
      if (d < bd) { bd = d; best = r; }
    }
    if (!best) return 0;
    const side = best.axis === 'x' ? Math.sign(z - best.c) : Math.sign(x - best.c);
    if (best.axis === 'x') return side > 0 ? -Math.PI / 2 : Math.PI / 2;
    return side > 0 ? 0 : Math.PI;
  }

  function place(x, z, yaw) {
    car.pos.set(x, game.world.heightAt(x, z), z);
    car.yaw = yaw;
    car.speed = 0;
    car.steer = 0;
    car.placed = true;
    model.group.visible = true;
    sync(0);
  }

  function summon() {
    if (car.active) return;
    const p = game.player.pos;
    const yawP = game.player.yaw;
    const baseYaw = nearestRoadYaw(p.x, p.z);
    for (const d of [4.5, 6, 8, 10, 13]) {
      for (let k = 0; k < 16; k++) {
        const a = yawP + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
        const x = p.x - Math.sin(a) * d, z = p.z - Math.cos(a) * d;
        for (const yaw of [baseYaw, baseYaw + Math.PI / 2]) {
          if (fitsAt(x, z, yaw)) {
            place(x, z, yaw);
            game.audio.play('horn', { pos: { x, y: 1, z }, dur: 0.18 });
            game.hud.flash('Your семёрка (D 107 ATM) is parked nearby');
            return;
          }
        }
      }
    }
    game.hud.flash('No room to park here. Try somewhere more open.');
  }

  function enter() {
    car.active = true;
    car.entries++;
    car.lookYaw = 0;
    car.lookPitch = -0.08;
    car.gear = 1;
    game.setController(controller);
    game.hud.setSpeed(0);
    game.audio.play('carDoor', { cabin: true, volume: 0.8 });
    const stubborn = car.entries % 3 === 2;
    setTimeout(() => game.audio.play('ignition', { cabin: true, stubborn, volume: 0.78 }), 220);
    if (stubborn) {
      setTimeout(() => game.hud.flash('Choke out, second try — it catches. Always does in summer.', 2600), 750);
    }
    if (!car.engine) car.engine = game.audio.loop('engine', { kind: 'petrol', pos: car.pos, volume: 1 });
    game.audio.setInterior(car.cam === 'seat');
    game.radio?.setActive(true, { volume: car.cam === 'seat' ? 0.24 : 0.14 });
    game.hud.setHint('<b>W/S</b> drive · <b>Shift</b> handbrake · <b>Space</b> horn · <b>B</b> radio · <b>L</b> lights · <b>Q/Z/X</b> signals · <b>F</b> camera · <b>E</b> out', 10);
  }

  function exit() {
    if (Math.abs(car.speed) > 1.5) {
      game.hud.flash('Stop the car first');
      return false;
    }
    car.speed = 0;
    const cos = Math.cos(car.yaw), sin = Math.sin(car.yaw);
    const spots = [[-car.width / 2 - 0.6, -0.2], [car.width / 2 + 0.6, -0.2], [0, car.length / 2 + 0.8], [0, -car.length / 2 - 0.8]];
    for (const [lx, lz] of spots) {
      const x = car.pos.x + lx * cos + lz * sin, z = car.pos.z - lx * sin + lz * cos;
      const q = { x, z };
      const near = game.world.colliders.near(x - 1, z - 1, x + 1, z + 1);
      let blocked = false;
      for (const c of near) if (pushCircle(q, 0.3, c, 0)) { blocked = true; break; }
      if (blocked) continue;
      car.active = false;
      game.audio.play('carDoor', { pos: car.pos, volume: 0.7 });
      game.player.placeAt(x, z, car.yaw + car.lookYaw, 0);
      game.setController(null);
      return true;
    }
    game.hud.flash('No room to open the door');
    return false;
  }

  /* ---------- physics ---------- */

  function collide() {
    const hits = [];
    rectProbes(car.pos.x, car.pos.z, car.width / 2 - PROBE_R * 0.5, car.length / 2 - PROBE_R * 0.5, car.yaw, probes);
    let pushX = 0, pushZ = 0, n = 0;
    const feet = car.pos.y;
    for (const p of probes) {
      const q = { x: p.x, z: p.z };
      const near = game.world.colliders.near(p.x - 1, p.z - 1, p.x + 1, p.z + 1);
      for (const c of near) pushCircle(q, PROBE_R, c, feet, 0.32, 1.4);
      for (const c of game.world.dynamic) {
        if (c === car.collider || Math.abs(c.cx - p.x) > 14 || Math.abs(c.cz - p.z) > 14) continue;
        if (pushCircle(q, PROBE_R, c, feet, 0.3, 1.4) && c.vehicle) hits.push(c.vehicle);
      }
      const dx = q.x - p.x, dz = q.z - p.z;
      if (dx || dz) { pushX += dx; pushZ += dz; n++; }
    }
    if (n) {
      car.pos.x += pushX / n * 1.6;
      car.pos.z += pushZ / n * 1.6;
      const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
      const into = -(pushX * fx + pushZ * fz) / Math.max(1e-6, Math.hypot(pushX, pushZ));
      const impact = Math.abs(car.speed) * Math.max(0, into * Math.sign(car.speed || 1));
      if (impact > 2.5) {
        game.audio.play('thud', { pos: car.pos, volume: Math.min(1, impact / 12) });
        if (impact > 6 && car.bumpCool <= 0) {
          car.bumpCool = 5;
          game.hud.flash("The icon card slid across the dash. The bumper is Soviet steel; it'll survive.", 2600);
        }
      }
      // Make bumped AI vehicles react: brake & honk indignantly!
      for (const v of hits) {
        v.v = Math.min(v.v, 1.5);
        if ((v.honkT ?? 0) <= 0.5) {
          v.honkT = 3.2;
          game.audio.play('horn', { pos: { x: v.x, y: 1, z: v.z }, rate: 1 + (v.id % 3) * 0.08, dur: 0.42 });
        }
      }
      car.speed *= into > 0.4 ? 0.35 : 0.9;
    }
    return hits;
  }

  function wheelHeights() {
    const cos = Math.cos(car.yaw), sin = Math.sin(car.yaw);
    const hx = car.width / 2 - 0.15, hz = model.wheelbase / 2;
    const at = (lx, lz) => {
      const x = car.pos.x + lx * cos + lz * sin, z = car.pos.z - lx * sin + lz * cos;
      return game.world.heightAt(x, z, car.pos.y + 0.2);
    };
    return { fl: at(-hx, -hz), fr: at(hx, -hz), rl: at(-hx, hz), rr: at(hx, hz) };
  }

  function sync(dt) {
    const g = model.group;
    const h = wheelHeights();
    const yTarget = (h.fl + h.fr + h.rl + h.rr) / 4;
    car.y = dt ? damp(car.y, yTarget, 14, dt) : yTarget;
    const pitchT = Math.atan2(((h.rl + h.rr) - (h.fl + h.fr)) / 2, model.wheelbase);
    const rollT = Math.atan2(((h.fr + h.rr) - (h.fl + h.rl)) / 2, car.width - 0.3);
    const accelPitch = clamp(-(car.accel || 0) * 0.008, -0.04, 0.03);
    const turnRoll = clamp(car.speed * car.steer * 0.032, -0.065, 0.065);
    car.pitch = dt ? damp(car.pitch, -pitchT + accelPitch, 8, dt) : -pitchT;
    car.roll = dt ? damp(car.roll, rollT + turnRoll, 8, dt) : rollT;
    car.pos.y = car.y;
    g.position.set(car.pos.x, car.y, car.pos.z);
    g.rotation.set(car.pitch, car.yaw, car.roll, 'YXZ');
    for (const w of model.wheels) w.rotation.x = -car.wheelAngle;
    for (const s of model.steer) s.rotation.y = car.steer;
    if (model.brake) model.brake.visible = (car.braking || false);

    // Headlights: manual toggle or auto-on at dusk/night
    const night = game.tod?.night ?? 0;
    const lightsOn = car.lightsManual !== null ? car.lightsManual : (car.active && night > 0.22);
    headGroup.visible = lightsOn;
    if (lightsOn) beamMat.opacity = 0.16 + night * 0.34;

    // Player turn signals / hazards + relay tick-tock
    if (model.blink) {
      if (car.signal !== 0 && car.active) {
        const prev = Math.floor(car.blinkPhase * 2.4);
        car.blinkPhase += dt;
        const cur = Math.floor(car.blinkPhase * 2.4);
        const on = cur % 2 === 0;
        if (cur !== prev) game.audio.play('blinker', { cabin: true, hi: on, volume: 0.5 });
        model.blink.left.visible = on && (car.signal === -1 || car.signal === 2);
        model.blink.right.visible = on && (car.signal === 1 || car.signal === 2);
      } else {
        model.blink.left.visible = false;
        model.blink.right.visible = false;
      }
    }

    const c = car.collider;
    c.cx = car.pos.x; c.cz = car.pos.z;
    c.cos = Math.cos(car.yaw); c.sin = Math.sin(car.yaw);
  }

  function drive(dt) {
    const inp = game.input;
    const { fwd, side } = inp.axes();
    const handbrake = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const v = car.speed;
    let a = 0;
    car.braking = handbrake;
    if (handbrake) {
      a = -Math.sign(v) * BRAKE * 1.15;
    } else if (fwd > 0) {
      a = v < -0.3 ? BRAKE : THROTTLE * (1 - Math.pow(Math.max(v, 0) / TOP_SPEED, 2));
    } else if (fwd < 0) {
      if (v > 0.3) { a = -BRAKE; car.braking = true; } else a = -THROTTLE * 0.7 * (1 - Math.pow(Math.max(-v, 0) / REVERSE, 2));
    }
    const drag = 0.35 + 0.0035 * v * v;
    a -= Math.sign(v) * drag;
    if (!fwd && !handbrake && Math.abs(v) < 0.4) car.speed = 0;
    else car.speed = clamp(v + a * dt, -REVERSE, TOP_SPEED);
    car.accel = a;

    const steerMax = STEER_MAX / (1 + Math.abs(car.speed) / 9);
    car.steer = damp(car.steer, -side * steerMax, side ? 6 : 9, dt);
    // Handbrake tightens rear swing for fun gravel/asphalt slide
    const driftBoost = handbrake && Math.abs(car.speed) > 6 ? 1.55 : 1.0;
    const yawRate = (car.speed / model.wheelbase) * Math.tan(car.steer) * driftBoost;
    car.yaw = wrapAngle(car.yaw + yawRate * dt);

    car.skidCool = Math.max(0, car.skidCool - dt);
    car.bumpCool = Math.max(0, car.bumpCool - dt);
    if (handbrake && Math.abs(car.speed) > 7 && car.skidCool <= 0) {
      car.skidCool = 0.42;
      game.audio.play('skid', { pos: car.pos, volume: 0.7 });
    }

    const dist = car.speed * dt;
    const n = Math.max(1, Math.ceil(Math.abs(dist) / 0.25));
    for (let i = 0; i < n; i++) {
      car.pos.x += -Math.sin(car.yaw) * dist / n;
      car.pos.z += -Math.cos(car.yaw) * dist / n;
      collide();
    }
    car.pos.x = clamp(car.pos.x, BOUNDS.x0 + 1, BOUNDS.x1 - 1);
    car.pos.z = clamp(car.pos.z, BOUNDS.z0 + 1, BOUNDS.z1 - 1);
    car.wheelAngle += dist / model.wheelRadius;

    // Real 5-speed gear selection + shift clunk
    const kmh = Math.abs(car.speed) * 3.6;
    let gIdx = 1;
    for (let i = 1; i < 5; i++) if (kmh >= GEARS_KMH[i]) gIdx = i + 1;
    if (gIdx !== car.gear) {
      if (Math.abs(car.speed) > 2) game.audio.play('gearShift', { cabin: true, volume: 0.65 });
      car.gear = gIdx;
    }
    if (kmh > 96 && !car.fastWarned) {
      car.fastWarned = true;
      game.hud.flash('100 km/h in a семёрка. The mirrors vibrate into impressionism.', 2800);
    }
  }

  function camera(dt) {
    const cam = game.camera;
    const { dx, dy } = game.input.takeLook();
    car.lookYaw -= dx;
    car.lookPitch = clamp(car.lookPitch - dy, -0.9, 0.5);
    if (dx || dy) car.lookIdle = 0; else car.lookIdle += dt;
    if (car.cam === 'chase' && car.lookIdle > 1.6 && Math.abs(car.speed) > 2) {
      car.lookYaw = damp(car.lookYaw, 0, 1.5, dt);
      car.lookPitch = damp(car.lookPitch, -0.08, 1.5, dt);
    }
    if (car.cam === 'seat') {
      const e = model.driverEye;
      tmp.set(e.x, e.y, e.z).applyEuler(model.group.rotation).add(model.group.position);
      cam.position.copy(tmp);
      cam.rotation.set(car.lookPitch + car.pitch * 0.6, car.yaw + car.lookYaw, car.roll * 0.6, 'YXZ');
      return;
    }
    const yaw = car.yaw + car.lookYaw;
    const back = 6.6, up = 2.3;
    const wantX = car.pos.x + Math.sin(yaw) * back * Math.cos(car.lookPitch);
    const wantZ = car.pos.z + Math.cos(yaw) * back * Math.cos(car.lookPitch);
    const wantY = car.y + up - Math.sin(car.lookPitch) * back * 0.9;
    if (!camPos.lengthSq()) camPos.set(wantX, wantY, wantZ);
    camPos.x = damp(camPos.x, wantX, 9, dt);
    camPos.z = damp(camPos.z, wantZ, 9, dt);
    camPos.y = damp(camPos.y, Math.max(car.y + 0.6, wantY), 6, dt);
    camTarget.set(car.pos.x - Math.sin(yaw) * 2.5, car.y + 1.2, car.pos.z - Math.cos(yaw) * 2.5);
    cam.position.copy(camPos);
    cam.lookAt(camTarget);
  }

  const controller = {
    name: 'car',
    crosshair: false,
    get pos() { return car.pos; },
    get yaw() { return car.yaw; },
    enter() {
      camPos.set(0, 0, 0);
      model.group.visible = true;
      if (model.interior) model.interior.visible = car.cam === 'seat';
    },
    exit() {
      car.active = false;
      game.hud.setSpeed(null);
      game.audio.setInterior(false);
      game.radio?.setActive(false);
      if (model.interior) model.interior.visible = false;
      if (car.engine) { car.engine.stop(); car.engine = null; }
    },
    update(dt) {
      drive(dt);
      sync(dt);
      camera(dt);
      const kmh = Math.abs(car.speed) * 3.6;
      game.hud.setSpeed(car.speed * 3.6);
      const gLo = GEARS_KMH[car.gear - 1], gHi = GEARS_KMH[car.gear];
      const rpm = 0.88 + clamp((kmh - gLo) / Math.max(12, gHi - gLo), 0, 1.15) * 2.6;
      car.engine?.set({ pos: car.pos, rate: rpm, load: clamp(car.accel / 3 + 0.4, 0, 1) });
    },
    onInteract() { exit(); return true; },
    prompt: () => null,
  };

  game.input.on('KeyV', () => {
    if (!game.controller) summon();
  });
  game.input.on('KeyF', () => {
    if (!car.active) return;
    car.cam = car.cam === 'chase' ? 'seat' : 'chase';
    model.group.visible = true;
    if (model.interior) model.interior.visible = car.cam === 'seat';
    game.audio.setInterior(car.cam === 'seat');
    game.radio?.setActive(true, { volume: car.cam === 'seat' ? 0.24 : 0.14 });
    game.hud.flash(car.cam === 'seat' ? "driver's seat" : 'chase camera', 900);
  });
  game.input.on('KeyB', () => {
    if (car.active) game.radio?.next();
  });
  game.input.on('KeyL', () => {
    if (!car.active) return;
    const cur = car.lightsManual !== null ? car.lightsManual : (game.tod?.night ?? 0) > 0.22;
    car.lightsManual = !cur;
    game.audio.play('click', { cabin: true, volume: 0.6 });
    game.hud.flash(car.lightsManual ? 'Headlights on' : 'Headlights off', 1200);
  });
  game.input.on('KeyQ', () => { if (car.active) car.signal = car.signal === -1 ? 0 : -1; });
  game.input.on('KeyZ', () => { if (car.active) car.signal = car.signal === 1 ? 0 : 1; });
  game.input.on('KeyX', () => {
    if (!car.active) return;
    car.signal = car.signal === 2 ? 0 : 2;
    game.hud.flash(car.signal === 2 ? 'Hazard lights on (аварийка)' : 'Hazard lights off', 1200);
  });
  game.input.on('Space', () => {
    if (car.active) game.audio.play('horn', { pos: car.pos, dur: 0.4 });
  });

  return {
    get active() { return car.active; },
    get pos() { return car.pos; },
    get speed() { return car.speed; },
    get width() { return car.width; },
    get length() { return car.length; },
    get placed() { return car.placed; },
    get yaw() { return car.yaw; },
    summon, place, model,
    shoveTo(x, z) { car.pos.x = x; car.pos.z = z; car.speed = 0; sync(0); },
    enter: () => { if (car.placed && !car.active) enter(); },
    update() {},
  };
}

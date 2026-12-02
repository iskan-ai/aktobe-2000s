import * as THREE from 'three';
import { cel } from '../core/toon.js';
import { rngKit, damp } from '../core/util.js';
import { ROADS, STOPS, JUNCTIONS, BLOCKS, RAIL, halfWidth, outerEdge } from './plan.js';
import { BENCHES } from './props/street.js';

/* ------------------------------------------------------------------ *
 * Living Aktobe Townspeople (City 2.0) — eliminates Known Limit #1.
 *
 * Every pedestrian, bus-stop waiter, bazaar vendor, seated courtyard
 * babushka, and the railway level-crossing keeper lives inside a single
 * THREE.BatchedMesh (1 draw call + 1 shadow pass!).
 *
 * Each person is an articulated 8-part cel-shaded rig:
 *   torso, head, hair/scarf, armL, armR, legL, legR, prop (bag/flag)
 * Coloured per-instance via a tiny DataTexture (skin, top, bottom, hair)
 * so 75+ citizens share 8 tiny geometries with rich 2007 Aktobe outfits.
 * ------------------------------------------------------------------ */

const VIEW_DIST = 135;
const NEAR_DIST = 48;

/* ---------------- part geometries (with colour-channel tags) ---------------- */

function taggedBox(w, h, d, cx, cy, cz, channel) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(cx, cy, cz);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  const tag = new Float32Array(n);
  col.fill(1);
  tag.fill(channel); // 0=skin, 1=top, 2=bottom, 3=hair/hat, 4=shoes/dark, 5=prop
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('partTag', new THREE.BufferAttribute(tag, 1));
  return g;
}

function taggedCyl(rt, rb, h, seg, cx, cy, cz, channel) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg).toNonIndexed();
  g.translate(cx, cy, cz);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  const tag = new Float32Array(n);
  col.fill(1);
  tag.fill(channel);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('partTag', new THREE.BufferAttribute(tag, 1));
  return g;
}

function mergeParts(geos) {
  let verts = 0;
  for (const g of geos) verts += g.attributes.position.count;
  const pos = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const tag = new Float32Array(verts);
  let o = 0;
  for (const g of geos) {
    const p = g.attributes.position.array;
    const nr = g.attributes.normal.array;
    const c = g.attributes.color.array;
    const t = g.attributes.partTag.array;
    pos.set(p, o * 3);
    nor.set(nr, o * 3);
    col.set(c, o * 3);
    tag.set(t, o);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('partTag', new THREE.BufferAttribute(tag, 1));
  return out;
}

function taggedSphere(r, ws, hs, cx, cy, cz, channel, sy = 1, sz = 1) {
  const g = new THREE.SphereGeometry(r, ws, hs).toNonIndexed();
  g.scale(1, sy, sz);
  g.translate(cx, cy, cz);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  const tag = new Float32Array(n);
  col.fill(1);
  tag.fill(channel);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('partTag', new THREE.BufferAttribute(tag, 1));
  return g;
}

function buildPartGeos() {
  // Sculpted stylized cel-shaded proportions (rounded heads & tapered limbs,
  // matching Aktobe's cartoony-realistic style rather than blocky cubes)
  const torso = mergeParts([
    taggedCyl(0.19, 0.16, 0.50, 10, 0, 0.28, 0, 1),     // chest / shirt
    taggedSphere(0.19, 8, 6, 0, 0.50, 0, 1, 0.45, 0.65), // rounded shoulders
    taggedCyl(0.16, 0.17, 0.16, 10, 0, -0.02, 0, 2),    // hips / belt
    taggedCyl(0.055, 0.06, 0.10, 8, 0, 0.59, 0, 0),     // neck
  ]);
  const dressTorso = mergeParts([
    taggedCyl(0.165, 0.145, 0.48, 10, 0, 0.27, 0, 1),
    taggedSphere(0.165, 8, 6, 0, 0.48, 0, 1, 0.45, 0.68),
    taggedCyl(0.15, 0.25, 0.46, 10, 0, -0.18, 0, 2),    // summer skirt / dress
    taggedCyl(0.05, 0.055, 0.10, 8, 0, 0.57, 0, 0),
  ]);
  const head = mergeParts([
    taggedSphere(0.115, 10, 8, 0, 0.12, 0, 0, 1.12, 1.02),       // head
    taggedSphere(0.122, 10, 6, 0, 0.16, -0.015, 3, 0.92, 1.02),  // hair dome
    taggedBox(0.032, 0.022, 0.02, -0.04, 0.13, 0.108, 4),        // left eye
    taggedBox(0.032, 0.022, 0.02,  0.04, 0.13, 0.108, 4),        // right eye
  ]);
  const headScarf = mergeParts([
    taggedSphere(0.112, 10, 8, 0, 0.12, 0.01, 0, 1.10, 1.0),
    taggedSphere(0.128, 10, 8, 0, 0.13, -0.015, 3, 1.12, 1.08),  // babushka platok headscarf
    taggedCyl(0.11, 0.15, 0.12, 8, 0, 0.02, -0.02, 3),           // knotted scarf collar
    taggedBox(0.03, 0.02, 0.02, -0.038, 0.13, 0.112, 4),
    taggedBox(0.03, 0.02, 0.02,  0.038, 0.13, 0.112, 4),
  ]);
  const headCap = mergeParts([
    taggedSphere(0.115, 10, 8, 0, 0.12, 0, 0, 1.12, 1.02),
    taggedSphere(0.124, 10, 6, 0, 0.17, -0.005, 3, 0.72, 1.04),  // cap crown
    taggedCyl(0.11, 0.11, 0.024, 8, 0, 0.175, 0.085, 3),         // cap brim
    taggedBox(0.032, 0.022, 0.02, -0.04, 0.13, 0.108, 4),
    taggedBox(0.032, 0.022, 0.02,  0.04, 0.13, 0.108, 4),
  ]);
  // Arm pivoted at shoulder (0, 0, 0) hanging down along -y
  const arm = mergeParts([
    taggedCyl(0.058, 0.048, 0.30, 8, 0, -0.15, 0, 1),   // sleeve
    taggedCyl(0.044, 0.036, 0.25, 8, 0, -0.41, 0, 0),   // forearm
    taggedSphere(0.042, 6, 5, 0, -0.55, 0, 0, 1.1, 0.9), // hand
  ]);
  // Leg pivoted at hip (0, 0, 0) hanging down along -y
  const leg = mergeParts([
    taggedCyl(0.082, 0.062, 0.68, 8, 0, -0.34, 0, 2),   // trousers / leg
    taggedBox(0.11, 0.09, 0.22, 0, -0.72, 0.045, 4),    // shoe
  ]);
  // Checkered bazaar / shopping bag held in right hand
  const bag = mergeParts([
    taggedBox(0.11, 0.32, 0.34, 0, -0.18, 0, 5),
    taggedBox(0.03, 0.11, 0.18, 0, 0.02, 0, 4),
  ]);
  // Crossing keeper's yellow railway flag
  const flag = mergeParts([
    taggedCyl(0.014, 0.014, 0.62, 5, 0, 0.24, 0, 4),
    taggedBox(0.02, 0.28, 0.36, 0, 0.42, 0.18, 5),
  ]);
  return { torso, dressTorso, head, headScarf, headCap, arm, leg, bag, flag };
}

function peopleMaterial(paletteTex) {
  const mat = cel({ vertexColors: true, cache: false, grime: 0.02, dirt: 0.08, dirtH: 0.35, bands: 4 });
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms.paletteTex = { value: paletteTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_pars_vertex>', `#include <color_pars_vertex>
        attribute float partTag;
        uniform highp sampler2D paletteTex;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        #ifdef USE_BATCHING
        {
          int row = int( getIndirectIndex( gl_DrawID ) );
          int colIdx = int( partTag + 0.5 );
          vec3 pCol = texelFetch( paletteTex, ivec2( colIdx, row ), 0 ).rgb;
          vColor.rgb = pCol;
        }
        #endif`);
  };
  mat.customProgramCacheKey = () => 'cel3-ped';
  return mat;
}

/* ---------------- authentic June 2007 Aktobe outfits & dialogue ---------------- */

const SKINS = [0xe8c4a4, 0xdfb490, 0xd8a882, 0xf0cfb2, 0xe2ba96];
const HAIRS = [0x1c1816, 0x2a221d, 0x453528, 0x6a503a, 0x9e9a94];
const SCARVES = [0xd85a4a, 0xe8d8b0, 0x4b7ea6, 0xd8a63c, 0xc87a8c, 0xf0ece2];
const TOPS = [
  0x2c4870, 0xd8d4c8, 0xa83a36, 0x4d7a58, 0xe2b848, 0x3b3e46,
  0x7c9cb8, 0xc87858, 0xe8e2d0, 0x5c4c6e, 0x2e6478, 0x9c8e78,
];
const BOTTOMS = [0x2a364c, 0x383a40, 0x4c5a70, 0x6e6454, 0x26282e, 0x524840, 0x3a4a5e];
const SHOES = [0x242220, 0x3a2c22, 0x46484c, 0x2e2e32];
const BAGS = [0x2e5ea6, 0xb83a32, 0xd8a836, 0x4a7e56, 0xc8c0b0];

const LINES = {
  stroller: [
    '«Сәлеметсіз бе! Жара сегодня, под тридцать пять.»',
    '«Опять горячую воду отключили до двадцать четвёртого...»',
    '«Пух тополиный везде — в нос лезет, хоть в маске ходи.»',
    '«На «Кайрат» идёшь тридцатого? Стадион битком будет!»',
    '«В «Нурдаулете» сегодня очередь к банкомату на полчаса.»',
    '«Кеш жарық! Хороший вечер, ветерок пошёл.»',
    '«Хлеб на углу в «Айгериме» ещё тёплый, бери пока не разобрали.»',
    '«Доллар опять по 122. Говорят, стабильно.»',
  ],
  waiter: [
    '«Четвёрка давно не было, минут пятнадцать уже стою.»',
    '«Троллейбус первый сейчас подойдёт — вон провода звенят.»',
    '«В сорок четвёртой маршрутке опять стоя ехать, не протолкнуться.»',
    '«Вы до вокзала? Тогда на четвёрку садитесь.»',
    '«Двенадцатый до аэропорта ходит по расписанию... почти.»',
  ],
  vendor: [
    '«Клубника свежая, с утра собрали! Попробуй, не стесняйся!»',
    '«Подходим, смотрим! Джинсы Турция, размеры все есть!»',
    '«Самса горячая, только из тандыра! Сочная!»',
    '«Құрт алыңыз, жаңа! Бери курт, в дорогу хорошо.»',
    '«Диски MP3, десять в одном! Качество — почти лицензия!»',
  ],
  babushka: [
    '«А ты чей будешь? Из третьего подъезда?»',
    '«Молодёжь пошла: одни сотовые на уме. Иди лучше поешь.»',
    '«Раньше здесь тихо было, а сейчас машины туда-сюда...»',
    '«Ой, балам, курт возьми с собой, а то худой совсем.»',
    '«Соседка с четвёртого опять ковёр выбивает — прямо на бельё!»',
  ],
  keeper: [
    '«За шлагбаум не заходи! Сейчас грузовой пойдёт, сорок вагонов.»',
    '«Дежурство до восьми вечера. Пассажирский на Алматы скоро.»',
    '«Осторожно на переезде! Водители вечно торопятся.»',
  ],
};

/* ---------------- sidewalk routes ---------------- */

function buildSidewalkRoutes() {
  const routes = [];
  for (const r of ROADS) {
    if (r.id === 'aero') continue;
    for (const side of [0, 1]) {
      const sign = side === 0 ? -1 : 1;
      // Place strollers squarely on the asphalt footpath (past the grass verge on wide avenues)
      const offset = halfWidth(r) + r.walk[side] * (r.walk[side] > 4 ? 0.68 : 0.56);
      const a = Math.max(r.a + 14, -185);
      const b = Math.min(r.b - 14, 185);
      if (b - a < 40) continue;
      if (r.axis === 'x') {
        routes.push({ axis: 'x', road: r, fixed: r.c + sign * offset, a, b });
      } else {
        routes.push({ axis: 'z', road: r, fixed: r.c + sign * offset, a, b });
      }
    }
  }
  return routes;
}

/* ---------------- system ---------------- */

export function createPedestrians(game) {
  const rng = rngKit(20070615);
  const geos = buildPartGeos();
  const routes = buildSidewalkRoutes();
  const people = [];

  const makeOutfit = (role) => {
    const isBabushka = role === 'babushka';
    const isKeeper = role === 'keeper';
    const isVendor = role === 'vendor';
    const isFemale = isBabushka || rng.chance(0.48);
    const skin = rng.pick(SKINS);
    const top = isKeeper ? 0xe87a24 : isVendor ? rng.pick([0x2d68a8, 0xc84838, 0xe8e4d8]) : rng.pick(TOPS);
    const bottom = isKeeper ? 0x283044 : rng.pick(BOTTOMS);
    const hair = isBabushka ? rng.pick(SCARVES) : isKeeper ? 0xe87a24 : rng.pick(HAIRS);
    const shoe = rng.pick(SHOES);
    const prop = isKeeper ? 0xf2d030 : rng.pick(BAGS);
    return {
      isFemale, isBabushka, isKeeper,
      hasCap: !isFemale && (isKeeper || rng.chance(0.28)),
      hasBag: !isKeeper && (isBabushka || (role === 'stroller' && rng.chance(0.36))),
      colors: [skin, top, bottom, hair, shoe, prop],
      scale: isBabushka ? rng.range(0.88, 0.96) : rng.range(0.92, 1.08),
    };
  };

  // 1. Sidewalk strollers (40)
  for (let i = 0; i < 40; i++) {
    const rt = routes[i % routes.length];
    const s = rng.range(rt.a + 8, rt.b - 8);
    const dir = rng.chance(0.5) ? 1 : -1;
    const x = rt.axis === 'x' ? s : rt.fixed + rng.range(-0.6, 0.6);
    const z = rt.axis === 'x' ? rt.fixed + rng.range(-0.6, 0.6) : s;
    const outfit = makeOutfit('stroller');
    people.push({
      role: 'stroller', outfit, rt, s, dir,
      x, y: 0.15, z,
      yaw: rt.axis === 'x' ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (dir > 0 ? 0 : Math.PI),
      speed: rng.range(1.15, 1.65),
      phase: rng.range(0, 12),
      walkBlend: 1,
      headYaw: 0,
      greetedAt: -10,
      crossOffset: rng.range(-0.55, 0.55),
    });
  }

  // 2. Bus stop waiters (12)
  for (const st of STOPS) {
    if (st.road === 'aero') continue;
    const r = ROADS.find((rr) => rr.id === st.road);
    if (!r) continue;
    const side = st.dir > 0 ? 1 : 0;
    const sign = side === 0 ? -1 : 1;
    // Stand on the asphalt pavement in front of the shelter, clear of the grass verge
    const off = halfWidth(r) + r.walk[side] * (r.walk[side] > 4 ? 0.62 : 0.52);
    const count = (st.id.startsWith('rynok') || st.id.startsWith('akimat') || st.id === 'vokzal') ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const along = st.at + (k - 0.5) * 2.1 + rng.range(-0.4, 0.4);
      const x = r.axis === 'x' ? along : r.c + sign * off;
      const z = r.axis === 'x' ? r.c + sign * off : along;
      const yaw = r.axis === 'x' ? (side === 0 ? 0 : Math.PI) : (side === 0 ? Math.PI / 2 : -Math.PI / 2);
      people.push({
        role: 'waiter', outfit: makeOutfit('waiter'),
        x, y: 0.15, z, yaw,
        speed: 0, phase: rng.range(0, 12), walkBlend: 0, headYaw: 0, greetedAt: -10,
      });
    }
  }

  // 3. Central Square & Bazaar vendors / strollers (10)
  const bazaarSpots = [
    [22, -32, 0], [34, -36, Math.PI], [52, -40, 0], [66, -34, Math.PI / 2],
    [42, -55, 0], [58, -58, -Math.PI / 2], [46, -24, 0], [30, -48, Math.PI / 2],
  ];
  for (const [bx, bz, byaw] of bazaarSpots) {
    people.push({
      role: 'vendor', outfit: makeOutfit('vendor'),
      x: bx, y: 0.15, z: bz, yaw: byaw,
      speed: 0, phase: rng.range(0, 12), walkBlend: 0, headYaw: 0, greetedAt: -10,
    });
  }

  // 4. Courtyard & park seated babushkas / pensioners (up to 10 on benches)
  const benchPool = BENCHES.filter((b) => Math.abs(b.x) < 170 && b.z > -120 && b.z < 120);
  const stepB = Math.max(1, Math.floor(benchPool.length / 10));
  for (let i = 0; i < benchPool.length && people.length < 72; i += stepB) {
    const b = benchPool[i];
    const sideOff = rng.range(-0.35, 0.35);
    const sx = b.x + Math.cos(b.facing) * sideOff;
    const sz = b.z - Math.sin(b.facing) * sideOff;
    people.push({
      role: 'babushka', outfit: makeOutfit('babushka'),
      x: sx, y: b.y + 0.02, z: sz, yaw: b.facing + Math.PI,
      seated: true, speed: 0, phase: rng.range(0, 12), walkBlend: 0, headYaw: 0, greetedAt: -10,
    });
  }

  // 5. Level-crossing keeper (дежурная по переезду) by пр. Санкибай батыра crossing
  const keeper = {
    role: 'keeper', outfit: makeOutfit('keeper'),
    x: -11.8, y: 0.15, z: RAIL.corridor[1] + 2.8, yaw: -Math.PI / 2,
    speed: 0, phase: 0, walkBlend: 0, headYaw: 0, greetedAt: -10,
    flagRaise: 0,
  };
  people.push(keeper);

  /* ---- build single BatchedMesh ---- */
  const partList = Object.entries(geos);
  let totalInst = 0;
  for (const p of people) {
    totalInst += 6 + (p.outfit.hasBag || p.outfit.isKeeper ? 1 : 0);
  }
  const totalVerts = partList.reduce((s, [, g]) => s + g.attributes.position.count, 0);
  const palData = new Float32Array(6 * 4 * totalInst);
  const palTex = new THREE.DataTexture(palData, 6, totalInst, THREE.RGBAFormat, THREE.FloatType);
  palTex.needsUpdate = true;

  const mesh = new THREE.BatchedMesh(totalInst, totalVerts, 0, peopleMaterial(palTex));
  mesh.name = 'pedestrians';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const geoIds = {};
  for (const [name, g] of partList) geoIds[name] = mesh.addGeometry(g);

  const _c = new THREE.Color();
  for (const p of people) {
    const o = p.outfit;
    const tId = o.isFemale ? geoIds.dressTorso : geoIds.torso;
    const hId = o.isBabushka ? geoIds.headScarf : (o.hasCap ? geoIds.headCap : geoIds.head);
    const parts = [
      ['torso', tId],
      ['head', hId],
      ['armL', geoIds.arm],
      ['armR', geoIds.arm],
      ['legL', geoIds.leg],
      ['legR', geoIds.leg],
    ];
    if (o.isKeeper) parts.push(['prop', geoIds.flag]);
    else if (o.hasBag) parts.push(['prop', geoIds.bag]);

    p.slots = {};
    for (const [slotName, gId] of parts) {
      const idx = mesh.addInstance(gId);
      p.slots[slotName] = idx;
      for (let c = 0; c < 6; c++) {
        _c.set(o.colors[c]).toArray(palData, (idx * 6 + c) * 4);
      }
      mesh.setVisibleAt(idx, false);
    }
    p.shown = false;
  }
  palTex.needsUpdate = true;
  game.scene.add(mesh);

  // Register a single dynamic greet interactable for whichever citizen is nearest
  let greetTarget = null;
  const greetInteract = {
    x: 0, y: 1.2, z: 0, w: 1.4, h: 1.8, d: 1.4,
    label: 'Say hello',
    enabled: () => !!greetTarget,
    action: (g) => {
      if (!greetTarget) return;
      greetTarget.greetedAt = g.time;
      const pool = LINES[greetTarget.role] || LINES.stroller;
      const line = pool[Math.floor((g.time * 7 + greetTarget.phase * 13) % pool.length)];
      g.hud.flash(line, 3400);
      g.audio.play('click', { volume: 0.15 });
      g.checklist?.mark('greet');
    },
  };
  game.world.interactables.push(greetInteract);

  /* ---- posing helpers ---- */
  const _m = new THREE.Matrix4();
  const _m2 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _sc = new THREE.Vector3();

  function setShow(p, on) {
    if (p.shown === on) return;
    p.shown = on;
    for (const idx of Object.values(p.slots)) mesh.setVisibleAt(idx, on);
  }

  function pose(p, t) {
    const s = p.outfit.scale;
    const wb = p.walkBlend;
    const ph = p.phase;
    const stride = Math.sin(ph) * 0.48 * wb;
    const bob = Math.abs(Math.sin(ph)) * 0.045 * wb;
    const hipY = p.seated ? p.y + 0.44 : p.y + 0.78 * s + bob;

    // Root yaw frame
    _e.set(0, p.yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _sc.set(s, s, s);

    // Torso
    const lean = p.seated ? -0.05 : 0.04 * wb;
    _e.set(lean, p.yaw + Math.sin(ph) * 0.06 * wb, 0, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(_pos.set(p.x, hipY, p.z), _q, _sc);
    mesh.setMatrixAt(p.slots.torso, _m);

    // Head
    const nod = p.seated ? Math.sin(t * 2.1 + p.phase) * 0.07 : 0;
    _e.set(nod, p.yaw + p.headYaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(_pos.set(p.x, hipY + 0.62 * s, p.z), _q, _sc);
    mesh.setMatrixAt(p.slots.head, _m);

    const cosY = Math.cos(p.yaw), sinY = Math.sin(p.yaw);
    const localPt = (lx, ly, lz) => _pos.set(
      p.x + (lx * cosY + lz * sinY) * s,
      hipY + ly * s,
      p.z + (-lx * sinY + lz * cosY) * s,
    );

    // Arms
    const armSwingL = p.seated ? -0.55 + Math.sin(t * 1.9 + p.phase) * 0.14 : -stride * 0.85;
    const armSwingR = p.outfit.isKeeper
      ? -p.flagRaise * 1.35 - 0.15
      : (p.seated ? -0.55 : (p.outfit.hasBag ? 0.08 : stride * 0.85));

    _e.set(armSwingL, p.yaw, 0.06, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(localPt(-0.26, 0.50, 0), _q, _sc);
    mesh.setMatrixAt(p.slots.armL, _m);

    _e.set(armSwingR, p.yaw, -0.06, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(localPt(0.26, 0.50, 0), _q, _sc);
    mesh.setMatrixAt(p.slots.armR, _m);

    // Prop (bag or crossing keeper flag) attached to right hand
    if (p.slots.prop !== undefined) {
      _m2.makeTranslation(0, -0.52, 0.04);
      _m.multiply(_m2);
      mesh.setMatrixAt(p.slots.prop, _m);
    }

    // Legs
    const legPitchL = p.seated ? -1.35 : stride;
    const legPitchR = p.seated ? -1.35 : -stride;
    _e.set(legPitchL, p.yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(localPt(-0.10, -0.02, 0), _q, _sc);
    mesh.setMatrixAt(p.slots.legL, _m);

    _e.set(legPitchR, p.yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(localPt(0.10, -0.02, 0), _q, _sc);
    mesh.setMatrixAt(p.slots.legR, _m);
  }

  /* ---- check if stroller is about to enter a red pedestrian junction ---- */
  function blockedByRedLight(p) {
    const sig = game.traffic?.signals;
    if (!sig) return false;
    for (const j of JUNCTIONS) {
      if (!j.signal) continue;
      const along = p.rt.axis === 'x' ? j.x : j.z;
      const half = p.rt.axis === 'x' ? j.hx : j.hz;
      const distAhead = (along - p.s) * p.dir;
      // Pause right at the kerb before stepping into the crosswalk if signal is not green for this axis
      if (distAhead > half + 0.3 && distAhead < half + 2.4) {
        const st = sig.stateFor?.(j, p.rt.axis === 'x' ? 'W' : 'N');
        if (st && st !== 'G') return true;
      }
    }
    return false;
  }

  let checkAcc = 0;

  return {
    people,
    /** Used by traffic AI to yield smoothly to pedestrians actively crossing a carriageway. */
    crossingNear(x, z, r = 3.2) {
      const r2 = r * r;
      for (const p of people) {
        if (p.role !== 'stroller' || p.walkBlend < 0.2) continue;
        const dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz < r2) return true;
      }
      return false;
    },
    update(dt) {
      const cam = game.camera.position;
      const t = game.time;
      checkAcc += dt;
      const recheck = checkAcc > 0.25;
      if (recheck) checkAcc = 0;

      // Update crossing keeper when a train approaches the level crossing
      const barrierDown = !!game.rail?.crossing && game.rail.crossing !== 'open';
      keeper.flagRaise = damp(keeper.flagRaise, barrierDown ? 1 : 0, 5, dt);
      keeper.x = damp(keeper.x, barrierDown ? -14.2 : -11.8, 3, dt);

      let nearest = null, bestD2 = 3.2 * 3.2;

      for (const p of people) {
        // Movement for strollers
        if (p.role === 'stroller') {
          const stopped = blockedByRedLight(p) || (t - p.greetedAt < 2.2);
          p.walkBlend = damp(p.walkBlend, stopped ? 0 : 1, 7, dt);
          if (p.walkBlend > 0.02) {
            p.s += p.dir * p.speed * p.walkBlend * dt;
            p.phase += dt * p.speed * 4.4 * p.walkBlend;
            if (p.s > p.rt.b) { p.s = p.rt.b; p.dir = -1; }
            else if (p.s < p.rt.a) { p.s = p.rt.a; p.dir = 1; }
            p.x = p.rt.axis === 'x' ? p.s : p.rt.fixed + p.crossOffset;
            p.z = p.rt.axis === 'x' ? p.rt.fixed + p.crossOffset : p.s;
            const targetYaw = p.rt.axis === 'x'
              ? (p.dir > 0 ? Math.PI / 2 : -Math.PI / 2)
              : (p.dir > 0 ? 0 : Math.PI);
            p.yaw = targetYaw;
          }
        }

        const dx = p.x - cam.x, dz = p.z - cam.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; nearest = p; }

        if (recheck) setShow(p, d2 < VIEW_DIST * VIEW_DIST);
        if (!p.shown) continue;

        // Glance toward the player when passing close by
        let targetHead = 0;
        if (d2 < 36) {
          const toCam = Math.atan2(cam.x - p.x, cam.z - p.z);
          let diff = ((toCam - p.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          if (Math.abs(diff) < 1.1) targetHead = diff * 0.7;
        } else if (p.role === 'waiter') {
          targetHead = Math.sin(t * 0.55 + p.phase) * 0.45;
        }
        p.headYaw = damp(p.headYaw, targetHead, 5, dt);

        if (d2 < NEAR_DIST * NEAR_DIST || recheck) pose(p, t);
      }

      greetTarget = nearest;
      if (nearest) {
        greetInteract.x = nearest.x;
        greetInteract.y = nearest.y + 1.1;
        greetInteract.z = nearest.z;
        greetInteract.label = nearest.role === 'babushka' ? 'Chat with babushka'
          : nearest.role === 'vendor' ? 'Talk to vendor'
          : nearest.role === 'keeper' ? 'Talk to crossing keeper'
          : 'Say hello';
      }
    },
  };
}

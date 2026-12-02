import * as THREE from 'three';
import { PAL } from './palette.js';
import { flat } from './toon.js';
import { cirrusTex, canvasTex, cached } from './textures.js';
import { rngKit } from './util.js';

/* ------------------------------------------------------------------ *
 * Sky: a painted gradient dome, a ring of fair-weather cumulus and a
 * couple of cirrus bands. The dome and the clouds trail the camera, so
 * they never get closer.
 *
 * The dome is deep blue overhead and pales to a dusty steppe haze at the
 * horizon, which is the fog colour too, so the far edge of town melts
 * into the sky instead of stopping against it. Toward the sun the haze
 * warms to gold: a June evening, the sun low in the west.
 *
 * Cumulus are drawn cel style in three tones (lit crown, body, cool
 * shadowed base) with soft edges and a flat bottom, in a few variants so
 * the ring does not repeat. Clouds on the sun side get a warm rim.
 *
 * SUN_DIR is shared with the key light in main.js, so the glow in the
 * sky and the shadows on the ground agree: about seven in the evening in
 * June, the sun a little south of west and some 27 degrees up.
 * ------------------------------------------------------------------ */

export const SUN_DIR = new THREE.Vector3(-0.84, 0.47, 0.2).normalize();

/* ---------------- cumulus textures ---------------- */

function cumulusTex(seed) {
  return cached('cumulus|' + seed, () => canvasTex(512, 256, (ctx, w, h) => {
    const r = rngKit(seed);
    ctx.clearRect(0, 0, w, h);
    const base = h * 0.8;
    const puffs = [];
    const n = r.int(9, 15);
    for (let i = 0; i < n; i++) {
      const x = r.range(0.12, 0.88) * w;
      const edge = 1 - Math.abs(x / w - 0.5) * 1.35;
      const rad = r.range(0.16, 0.3) * h * (0.45 + edge * 0.7);
      puffs.push([x, base - rad * r.range(0.35, 1.25), rad]);
    }
    // a few small turrets on the crown
    for (let i = 0; i < 4; i++) {
      const p = r.pick(puffs);
      puffs.push([p[0] + r.range(-p[2] * 0.4, p[2] * 0.4), p[1] - p[2] * r.range(0.5, 0.8), p[2] * r.range(0.4, 0.6)]);
    }
    const disc = (x, y, rad, rgb, a) => {
      const g = ctx.createRadialGradient(x, y, rad * 0.8, x, y, rad);
      g.addColorStop(0, `rgba(${rgb},${a})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    };
    // shadowed base, the body, then the lit crown offset up and left
    // (the crown sits inside the body, so it shows only on top; the cool
    // underside comes from the gradient below)
    for (const [x, y, rad] of puffs) disc(x, y, rad, '226,229,236', 1);
    for (const [x, y, rad] of puffs) disc(x - rad * 0.12, y - rad * 0.26, rad * 0.68, '255,252,244', 1);
    // flat base, cumulus style, with a soft shadowed underside
    ctx.globalCompositeOperation = 'destination-out';
    const fade = ctx.createLinearGradient(0, base - h * 0.04, 0, base + h * 0.06);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, base - h * 0.04, w, h);
    ctx.globalCompositeOperation = 'source-atop';
    const under = ctx.createLinearGradient(0, base - h * 0.34, 0, base);
    under.addColorStop(0, 'rgba(170,180,204,0)');
    under.addColorStop(1, 'rgba(170,180,204,0.7)');
    ctx.fillStyle = under;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, { mips: true }));
}

/* ---------------- dome ---------------- */

export function buildSky(scene, radius = 800) {
  const geo = new THREE.SphereGeometry(radius, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(PAL.skyTop) },
      uMid: { value: new THREE.Color(PAL.skyMid) },
      uHaze: { value: new THREE.Color(PAL.skyHaze) },
      uGlow: { value: new THREE.Color(PAL.sunGlow) },
      uGold: { value: new THREE.Color(0xf3cf96) },
      uSun: { value: SUN_DIR.clone() },
      uStars: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uMid, uHaze, uGlow, uGold, uSun;
      uniform float uStars, uTime;
      varying vec3 vDir;

      float starHash( vec3 p ) {
        p = fract( p * vec3( 443.897, 441.423, 437.195 ) );
        p += dot( p, p.yzx + 19.19 );
        return fract( ( p.x + p.y ) * p.z );
      }

      void main() {
        vec3 d = normalize( vDir );
        vec3 sd = normalize( uSun );
        float h = d.y;
        float s = max( dot( d, sd ), 0.0 );
        // how much this part of the sky faces the sun, along the horizon
        float side = max( dot( normalize( vec2( d.x, d.z ) + 1e-5 ), normalize( sd.xz ) ), 0.0 );
        vec3 haze = mix( uHaze, uGold, pow( side, 2.6 ) * 0.62 );
        vec3 col = mix( haze, uMid, smoothstep( 0.0, 0.28, h ) );
        col = mix( col, uTop, smoothstep( 0.2, 0.9, h ) );
        // below the horizon: the dust layer, never a black hole
        col = mix( col, uHaze * 0.97, smoothstep( 0.0, -0.08, h ) );
        float sunAbove = smoothstep( -0.08, 0.06, sd.y );
        col = mix( col, uGlow, ( pow( s, 5.5 ) * 0.48 + pow( s, 44.0 ) * 0.55 ) * ( 0.25 + 0.75 * sunAbove ) );
        // HDR sun disc when above horizon
        col += uGlow * smoothstep( 0.9992, 0.99965, s ) * 2.1 * sunAbove;

        // Steppe stars + waxing moon at dusk & night
        if ( uStars > 0.01 && h > 0.02 ) {
          vec3 grid = floor( d * 210.0 );
          float rnd = starHash( grid );
          if ( rnd > 0.9935 ) {
            vec3 cellC = normalize( grid + 0.5 );
            float dist = length( d - cellC ) * 210.0;
            float tw = 0.68 + 0.32 * sin( uTime * ( 1.8 + rnd * 5.0 ) + rnd * 60.0 );
            float br = smoothstep( 0.38, 0.04, dist ) * tw * smoothstep( 0.04, 0.28, h );
            vec3 scol = mix( vec3( 0.85, 0.92, 1.0 ), vec3( 1.0, 0.94, 0.82 ), fract( rnd * 91.7 ) );
            col += scol * br * uStars * 1.45;
          }
          // Waxing moon high in the southeast
          vec3 moonDir = normalize( vec3( 0.45, 0.56, 0.52 ) );
          float mDot = dot( d, moonDir );
          float moonDisc = smoothstep( 0.99945, 0.99968, mDot );
          float moonHalo = pow( max( mDot, 0.0 ), 90.0 ) * 0.26;
          // Crescent cutout
          vec3 cutDir = normalize( moonDir + vec3( -0.014, 0.008, 0.0 ) );
          float cres = 1.0 - smoothstep( 0.9994, 0.9997, dot( d, cutDir ) ) * 0.82;
          col += vec3( 0.96, 0.94, 0.86 ) * ( moonDisc * cres * 1.85 + moonHalo ) * uStars;
        }
        gl_FragColor = vec4( col, 1.0 );
      }
    `,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);

  const clouds = new THREE.Group();
  const rng = rngKit(2007);
  const sunA = Math.atan2(SUN_DIR.z, SUN_DIR.x);
  const cloudMats = [11, 23, 37, 51].map((seed) => ({ seed, byTone: new Map() }));
  const allCloudMats = [];
  const matFor = (variant, towardSun) => {
    const step = Math.round(towardSun * 2);
    const v = cloudMats[variant];
    if (!v.byTone.has(step)) {
      const m = flat({ map: cumulusTex(v.seed), transparent: true, depthWrite: false, fog: false, cache: false });
      m.userData.sunFactor = step / 2;
      v.byTone.set(step, m);
      allCloudMats.push(m);
    }
    return v.byTone.get(step);
  };
  for (let i = 0; i < 30; i++) {
    const r = rng.range(radius * 0.6, radius * 0.9);
    const a = rng.range(0, Math.PI * 2);
    const far = r / radius;
    const w = rng.range(80, 200) * (1.25 - far * 0.35);
    const hgt = w * rng.range(0.4, 0.55);
    const y = rng.range(45, 150) * (1.3 - far * 0.4);
    const towardSun = Math.max(0, Math.cos(a - sunA));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt), matFor(i % 4, towardSun * towardSun));
    m.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    m.lookAt(0, y * 0.6, 0);
    m.renderOrder = -9;
    clouds.add(m);
  }
  const cirMat = flat({ map: cirrusTex(), transparent: true, opacity: 0.3, depthWrite: false, fog: false, cache: false });
  for (let i = 0; i < 5; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = radius * 0.8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(rng.range(400, 700), 70), cirMat);
    m.position.set(Math.cos(a) * r, rng.range(230, 320), Math.sin(a) * r);
    m.lookAt(0, 0, 0);
    m.renderOrder = -9;
    clouds.add(m);
  }
  // A faint high-altitude jet contrail arcing across the steppe sky
  const trailMat = flat({
    map: cached('contrail', () => canvasTex(256, 16, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(255,252,246,0)');
      g.addColorStop(0.25, 'rgba(255,252,246,0.45)');
      g.addColorStop(0.85, 'rgba(255,252,246,0.28)');
      g.addColorStop(1, 'rgba(255,252,246,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 5, w, 5);
    })),
    transparent: true, opacity: 0.45, depthWrite: false, fog: false, cache: false,
  });
  const contrail = new THREE.Mesh(new THREE.PlaneGeometry(520, 14), trailMat);
  contrail.position.set(-140, 360, -radius * 0.55);
  contrail.lookAt(0, 0, 0);
  contrail.rotation.z = 0.28;
  contrail.renderOrder = -9;
  clouds.add(contrail);

  clouds.frustumCulled = false;
  scene.add(clouds);

  const _cool = new THREE.Color();
  const _warm = new THREE.Color();
  const _nightCool = new THREE.Color(0x283552);
  const _nightWarm = new THREE.Color(0x3a4262);
  const _sunsetWarm = new THREE.Color(0xffb48a);
  const _dayCool = new THREE.Color(0xf4f4f6);
  const _dayWarm = new THREE.Color(0xffe8c4);

  return {
    dome,
    clouds,
    mat,
    applyTime(tod, dt = 0, time = 0) {
      const u = mat.uniforms;
      u.uTop.value.copy(tod.skyTop);
      u.uMid.value.copy(tod.skyMid);
      u.uHaze.value.copy(tod.skyHaze);
      u.uGlow.value.copy(tod.sunGlow);
      u.uGold.value.copy(tod.gold);
      u.uSun.value.copy(tod.sunDir);
      u.uStars.value = tod.stars;
      u.uTime.value = time;

      // Gentle westward-to-eastward steppe wind drift
      clouds.rotation.y += dt * 0.0016;
      const sunset = Math.max(0, 1 - Math.abs(tod.night - 0.38) / 0.38) * (tod.night > 0.05 && tod.night < 0.85 ? 1 : 0);
      _cool.copy(_dayCool).lerp(tod.skyMid, sunset * 0.45).lerp(_nightCool, tod.night);
      _warm.copy(_dayWarm).lerp(_sunsetWarm, sunset * 0.85).lerp(_nightWarm, tod.night);
      for (const m of allCloudMats) {
        m.color.copy(_cool).lerp(_warm, m.userData.sunFactor);
        m.opacity = 1 - tod.night * 0.35;
      }
      cirMat.color.copy(_warm);
      cirMat.opacity = 0.3 * (1 - tod.night * 0.65);
      trailMat.color.copy(_warm);
      trailMat.opacity = 0.42 * (1 - tod.night * 0.85);
    },
    follow(camera) {
      dome.position.copy(camera.position);
      clouds.position.set(camera.position.x, 0, camera.position.z);
    },
  };
}

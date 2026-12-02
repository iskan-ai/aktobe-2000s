import * as THREE from 'three';
import { CHIMNEYS } from './buildings/works.js';
import { GLOBAL_UNIFORMS } from '../core/toon.js';
import { rngKit } from '../core/util.js';

/* ------------------------------------------------------------------ *
 * Living Aktobe Sky & Atmosphere (2 draw calls total):
 *
 *  1. Chimney plumes: GPU-animated soft steam/smoke puffs drifting
 *     eastward on the steppe wind from boiler & ferroalloy stacks.
 *  2. June swifts (стрижи): 26 silhouetted birds banking & wheeling
 *     in tight evening flocks above the avenue, mosque minaret, and
 *     Central Square, flapping wings in the vertex shader.
 * ------------------------------------------------------------------ */

const FAR_CHIMNEYS = [
  { x: 385, y: 92, z: -372, r: 2.6 },
  { x: 405, y: 80, z: -372, r: 2.3 },
  { x: 468, y: 60, z: -345, r: 1.9 },
];

function buildPlumes(scene) {
  const stacks = [...CHIMNEYS, ...FAR_CHIMNEYS];
  const PER = 28;
  const total = stacks.length * PER;
  const origins = new Float32Array(total * 3);
  const meta = new Float32Array(total * 3); // phase, scale, speed
  const rng = rngKit(701);

  let idx = 0;
  for (const s of stacks) {
    for (let i = 0; i < PER; i++) {
      origins[idx * 3] = s.x;
      origins[idx * 3 + 1] = s.y;
      origins[idx * 3 + 2] = s.z;
      meta[idx * 3] = i / PER + rng.range(-0.02, 0.02);
      meta[idx * 3 + 1] = s.r * rng.range(1.5, 2.5);
      meta[idx * 3 + 2] = rng.range(0.06, 0.09);
      idx++;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(origins, 3));
  geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 3));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uNight: GLOBAL_UNIFORMS.uNight,
      uColor: { value: new THREE.Color(0xe6e0d4) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aMeta;
      uniform float uTime;
      varying float vAge;
      void main() {
        float age = fract( aMeta.x + uTime * aMeta.z );
        vAge = age;
        // Rise and drift east-southeast on the Aktobe steppe wind
        vec3 p = position;
        p.y += age * 34.0 + sin( age * 5.0 + aMeta.x * 12.0 ) * 1.4;
        p.x += age * age * 55.0 + age * 14.0;
        p.z += age * 10.0 + cos( age * 4.2 + aMeta.x * 9.0 ) * 2.2;
        vec4 mv = modelViewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * mv;
        float sz = aMeta.y * ( 0.8 + age * 4.5 );
        gl_PointSize = clamp( sz * 280.0 / max( -mv.z, 1.0 ), 3.0, 72.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uNight;
      varying float vAge;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length( c );
        if ( r > 0.5 ) discard;
        float soft = smoothstep( 0.5, 0.08, r );
        float fade = smoothstep( 0.0, 0.14, vAge ) * ( 1.0 - smoothstep( 0.55, 1.0, vAge ) );
        vec3 col = mix( uColor, vec3( 0.25, 0.30, 0.42 ), uNight );
        gl_FragColor = vec4( col, soft * fade * ( 0.32 - 0.14 * uNight ) );
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 1;
  scene.add(pts);
  return { mat };
}

function buildSwifts(scene) {
  // Simple swept-wing silhouette (4 triangles) animated in vertex shader
  const verts = new Float32Array([
    // body / left wing
    0, 0, 0.22,   -0.55, 0.04, -0.08,   0, 0, -0.20,
    // right wing
    0, 0, 0.22,    0, 0, -0.20,          0.55, 0.04, -0.08,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));

  const N = 26;
  const rng = rngKit(200706);
  const hubs = [
    { x: -20, y: 34, z: -12, r: 42 },  // avenue & bazaar
    { x: -165, y: 54, z: -90, r: 34 }, // Nurdaulet minaret
    { x: -86, y: 32, z: 45, r: 38 },   // Central Square
    { x: 40, y: 38, z: 65, r: 46 },    // Microdistrict roofs
  ];
  const birds = [];
  for (let i = 0; i < N; i++) {
    const h = hubs[i % hubs.length];
    birds.push({
      cx: h.x + rng.range(-12, 12),
      cy: h.y + rng.range(-6, 10),
      cz: h.z + rng.range(-12, 12),
      rx: h.r * rng.range(0.65, 1.25),
      rz: h.r * rng.range(0.55, 1.15),
      ang: rng.range(0, Math.PI * 2),
      spd: rng.range(0.32, 0.56) * (rng.chance(0.5) ? 1 : -1),
      bob: rng.range(0.8, 2.4),
      phase: rng.range(0, 20),
      scale: rng.range(0.85, 1.25),
    });
  }

  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uNight: GLOBAL_UNIFORMS.uNight,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      void main() {
        vec3 p = position;
        float ph = instanceMatrix[3].x * 0.27 + instanceMatrix[3].z * 0.19;
        // Swifts alternate rapid wingbeats with sleek glides
        float burst = smoothstep( -0.1, 0.4, sin( uTime * 0.9 + ph ) );
        float flap = sin( uTime * 19.0 + ph * 3.0 ) * 0.24 * burst;
        p.y += abs( p.x ) * flap;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( p, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      void main() {
        vec3 c = mix( vec3( 0.15, 0.14, 0.16 ), vec3( 0.06, 0.07, 0.10 ), uNight );
        gl_FragColor = vec4( c, 1.0 );
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const sc = new THREE.Vector3();

  return {
    mesh,
    update(t, night) {
      mat.uniforms.uTime.value = t;
      // Swifts roost at deep night
      mesh.visible = night < 0.78;
      if (!mesh.visible) return;
      for (let i = 0; i < N; i++) {
        const b = birds[i];
        const a = b.ang + t * b.spd;
        const x = b.cx + Math.cos(a) * b.rx;
        const z = b.cz + Math.sin(a) * b.rz;
        const y = b.cy + Math.sin(t * 0.7 + b.phase) * b.bob;
        const vx = -Math.sin(a) * b.rx * b.spd;
        const vz = Math.cos(a) * b.rz * b.spd;
        const yaw = Math.atan2(vx, vz);
        const bank = (b.spd > 0 ? -0.35 : 0.35);
        e.set(0, yaw, bank, 'YXZ');
        q.setFromEuler(e);
        pos.set(x, y, z);
        sc.setScalar(b.scale);
        m.compose(pos, q, sc);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function createAtmosphere(game) {
  const plumes = buildPlumes(game.scene);
  const swifts = buildSwifts(game.scene);
  return {
    update() {
      plumes.mat.uniforms.uTime.value = game.time;
      swifts.update(game.time, game.tod?.night ?? 0);
    },
  };
}

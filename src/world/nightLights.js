import * as THREE from 'three';
import { LAMP_HEADS } from './props/street.js';
import { canvasTex, cached } from '../core/textures.js';

/* ------------------------------------------------------------------ *
 * Dusk & night atmospheric lighting (2 draw calls total, 0 in daytime):
 *
 *  1. Soft additive sodium-vapor volumetric cones under streetlamps.
 *  2. Warm circular ground light pools beneath each lamp head.
 *
 * Uses InstancedMesh so hundreds of Aktobe streetlamps ignite cleanly
 * at twilight without adding point lights or breaking the draw-call budget.
 * ------------------------------------------------------------------ */

function poolTex() {
  return cached('lamp-pool', () => canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 206, 134, 0.95)');
    g.addColorStop(0.35, 'rgba(255, 186, 102, 0.45)');
    g.addColorStop(0.75, 'rgba(255, 160, 76, 0.12)');
    g.addColorStop(1, 'rgba(255, 140, 60, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
}

function coneTex() {
  return cached('lamp-cone', () => canvasTex(64, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255, 224, 168, 0.55)');
    g.addColorStop(0.28, 'rgba(255, 192, 114, 0.24)');
    g.addColorStop(0.75, 'rgba(255, 165, 86, 0.05)');
    g.addColorStop(1, 'rgba(255, 145, 70, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }));
}

function beamTex() {
  return cached('ai-beam2', () => canvasTex(64, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(1, h / w);
    const g = ctx.createRadialGradient(0, w * 0.14, 1, 0, 0, w * 0.46);
    g.addColorStop(0, 'rgba(255, 242, 200, 0.78)');
    g.addColorStop(0.45, 'rgba(255, 224, 158, 0.28)');
    g.addColorStop(0.84, 'rgba(255, 212, 140, 0.05)');
    g.addColorStop(1, 'rgba(255, 210, 140, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }));
}

export function createNightLights(game) {
  const n = LAMP_HEADS.length;
  if (!n) return { update() {} };

  const coneGeo = new THREE.CylinderGeometry(0.28, 4.2, 8.8, 14, 1, true);
  coneGeo.translate(0, -4.4, 0);
  const coneMat = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(0xffbd72) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
        vN = normalize( mat3( modelViewMatrix ) * mat3( instanceMatrix ) * normal );
        vV = normalize( -mv.xyz );
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        // Vertical fade from luminaire top (vUv.y = 1) down to ground (vUv.y = 0)
        float vert = pow( clamp( vUv.y, 0.0, 1.0 ), 1.75 ) * smoothstep( 1.0, 0.90, vUv.y );
        // Soft silhouette fade so cone edges dissolve smoothly into air
        float edge = pow( abs( dot( normalize( vN ), normalize( vV ) ) ), 1.9 );
        float a = vert * edge * uOpacity;
        gl_FragColor = vec4( uColor * a, a );
      }
    `,
  });
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, n);
  cones.frustumCulled = false;
  cones.renderOrder = 3;

  const poolGeo = new THREE.PlaneGeometry(11.5, 11.5);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex(),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    fog: true,
  });
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, n);
  pools.frustumCulled = false;
  pools.renderOrder = 2;

  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const h = LAMP_HEADS[i];
    const drop = Math.max(2.5, h.y - h.groundY);
    m.makeScale(1, drop / 8.6, 1);
    m.setPosition(h.x, h.y, h.z);
    cones.setMatrixAt(i, m);

    m.makeTranslation(h.x, h.groundY + 0.04, h.z);
    pools.setMatrixAt(i, m);
  }
  cones.instanceMatrix.needsUpdate = true;
  pools.instanceMatrix.needsUpdate = true;
  cones.visible = false;
  pools.visible = false;

  game.scene.add(cones, pools);

  // Moving AI vehicle headlights, ground beam cones & red taillights (3 InstancedMeshes at night)
  const MAX_V = 90;
  const vBeamGeo = new THREE.PlaneGeometry(3.4, 10.5);
  vBeamGeo.rotateX(-Math.PI / 2);
  const vBeamMat = new THREE.MeshBasicMaterial({
    map: beamTex(), transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
  const vBeams = new THREE.InstancedMesh(vBeamGeo, vBeamMat, MAX_V);
  vBeams.frustumCulled = false;
  vBeams.visible = false;
  vBeams.renderOrder = 2;

  const vHeadGeo = new THREE.BoxGeometry(0.24, 0.14, 0.08);
  const vHeadMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.7, 1.25) });
  const vHeads = new THREE.InstancedMesh(vHeadGeo, vHeadMat, MAX_V * 2);
  vHeads.frustumCulled = false;
  vHeads.visible = false;

  const vTailGeo = new THREE.BoxGeometry(0.24, 0.12, 0.08);
  const vTailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 0.22, 0.14) });
  const vTails = new THREE.InstancedMesh(vTailGeo, vTailMat, MAX_V * 2);
  vTails.frustumCulled = false;
  vTails.visible = false;

  game.scene.add(vBeams, vHeads, vTails);

  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);

  return {
    cones,
    pools,
    update() {
      const night = game.tod?.night ?? 0;
      const on = night > 0.14;
      cones.visible = on;
      pools.visible = on;
      vBeams.visible = on;
      vHeads.visible = on;
      vTails.visible = on;
      if (!on) return;
      const k = THREE.MathUtils.smoothstep(night, 0.14, 0.82);
      coneMat.uniforms.uOpacity.value = k * 0.24;
      poolMat.opacity = k * 0.36;
      vBeamMat.opacity = k * 0.34;

      const vehicles = game.traffic?.vehicles || [];
      let bi = 0, hi = 0;
      for (let i = 0; i < vehicles.length && bi < MAX_V; i++) {
        const v = vehicles[i];
        if (v.hidden) continue;
        const cos = Math.cos(v.heading), sin = Math.sin(v.heading);
        const fx = -sin, fz = -cos;
        const rx = cos, rz = -sin;
        const hw = v.wid * 0.34, hl = v.len * 0.5 + 0.03;
        _e.set(0, v.heading, 0, 'YXZ');
        _q.setFromEuler(_e);

        // Ground headlight pool ahead of vehicle
        m.compose(_p.set(v.x + fx * (hl + 5.1), 0.12, v.z + fz * (hl + 5.1)), _q, _s);
        vBeams.setMatrixAt(bi++, m);

        // Twin glowing headlights & taillights
        const ly = v.kind === 'bus' || v.kind === 'trolleybus' ? 0.88 : 0.64;
        for (const side of [-1, 1]) {
          m.compose(_p.set(v.x + fx * hl + rx * side * hw, ly, v.z + fz * hl + rz * side * hw), _q, _s);
          vHeads.setMatrixAt(hi, m);
          m.compose(_p.set(v.x - fx * hl + rx * side * hw, ly + 0.04, v.z - fz * hl + rz * side * hw), _q, _s);
          vTails.setMatrixAt(hi, m);
          hi++;
        }
      }
      vBeams.count = bi;
      vHeads.count = hi;
      vTails.count = hi;
      vBeams.instanceMatrix.needsUpdate = true;
      vHeads.instanceMatrix.needsUpdate = true;
      vTails.instanceMatrix.needsUpdate = true;
    },
  };
}

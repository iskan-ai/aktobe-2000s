import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PAL } from './palette.js';

/* ------------------------------------------------------------------ *
 * Render pipeline (City 2.0).
 *
 *   scene -> rtScene (colour + depth)
 *         -> ink     : outlines from the second difference of depth
 *         -> ao      : half-res depth-only contact AO + bilateral blur
 *         -> glow    : unclamped HDR dual-tier bloom (1/4 + 1/8 res)
 *         -> godrays : quarter-res crepuscular sun shafts through trees/blocks
 *         -> grade   : time-of-day split-tone + AO + bloom + godrays -> sRGB
 *         -> fxaa    : straight to the screen
 *
 * The ink idea (second difference of linear depth, so planar surfaces
 * never ink however oblique they are) is adapted from Sakura Crossing
 * (MIT).
 * ------------------------------------------------------------------ */

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`;

const INK_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uNear: { value: 0.1 },
    uFar: { value: 900 },
    uInk: { value: new THREE.Color(PAL.ink) },
    uThickness: { value: 1.2 },
    uSens: { value: 0.0048 },
    uConcave: { value: 0.03 },
    uConcaveAmount: { value: 0.32 },
    uFadeStart: { value: 34.0 },
    uFadeEnd: { value: 120.0 },
    uStrength: { value: 0.82 },
    uSkyDepth: { value: 700.0 },
    uFoliageInk: { value: 0.3 },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uTexel;
    uniform float uNear, uFar;
    uniform vec3 uInk;
    uniform float uThickness, uSens, uConcave, uConcaveAmount;
    uniform float uFadeStart, uFadeEnd, uStrength, uSkyDepth, uFoliageInk;
    varying vec2 vUv;

    float linearDepth( vec2 uv ) {
      float d = texture2D( tDepth, uv ).x;
      return -perspectiveDepthToViewZ( d, uNear, uFar );
    }

    void main() {
      vec3 col = texture2D( tDiffuse, vUv ).rgb;
      vec2 t = uTexel * uThickness;
      float dc = linearDepth( vUv );
      if ( dc > uSkyDepth ) { gl_FragColor = vec4( col, 1.0 ); return; }

      float dl = linearDepth( vUv - vec2( t.x, 0.0 ) );
      float dr = linearDepth( vUv + vec2( t.x, 0.0 ) );
      float du = linearDepth( vUv + vec2( 0.0, t.y ) );
      float dd = linearDepth( vUv - vec2( 0.0, t.y ) );

      float sx = ( dl + dr - 2.0 * dc ) / dc;
      float sy = ( du + dd - 2.0 * dc ) / dc;
      float convex  = max( 0.0,  sx ) + max( 0.0,  sy );
      float concave = max( 0.0, -sx ) + max( 0.0, -sy );

      float edge = smoothstep( uSens * 0.35, uSens, convex );
      edge = max( edge, smoothstep( uConcave, uConcave * 3.4, concave ) * uConcaveAmount );
      edge *= 1.0 - smoothstep( uFadeStart, uFadeEnd, dc );
      edge *= uStrength;
      // foliage writes alpha 0: a tree keeps its outline, but the leaf
      // clusters inside the canopy only get a faint line each
      float leafy = 1.0 - texture2D( tDiffuse, vUv ).a;
      edge *= mix( 1.0, uFoliageInk, leafy );

      vec3 line = mix( uInk, col * 0.38, 0.3 );
      gl_FragColor = vec4( mix( col, line, clamp( edge, 0.0, 1.0 ) ), 1.0 );
    }
  `,
};

/* Stylized half-res depth-only contact AO: 8 rotated Poisson-like taps
 * checking depth difference against expected view-space radius. Cheap,
 * zero extra scene draws, grounds vehicles, kerbs, benches & people. */
const AO_SHADER = {
  uniforms: {
    tDepth: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uNear: { value: 0.15 },
    uFar: { value: 1600 },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDepth;
    uniform vec2 uTexel;
    uniform float uNear, uFar;
    varying vec2 vUv;

    float linZ( vec2 uv ) {
      return -perspectiveDepthToViewZ( texture2D( tDepth, uv ).x, uNear, uFar );
    }
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {
      float zc = linZ( vUv );
      if ( zc > 115.0 ) { gl_FragColor = vec4( 1.0, 1.0, 1.0, 1.0 ); return; }

      // Screen-space radius scales inversely with distance, clamped to sensible pixel bounds
      float radPx = clamp( 22.0 / max( zc * 0.28, 1.0 ), 3.0, 16.0 );
      float ang = hash12( gl_FragCoord.xy ) * 6.2831853;
      float ca = cos( ang ), sa = sin( ang );
      mat2 rot = mat2( ca, -sa, sa, ca );

      // Estimate surface depth slope so flat oblique roads/walls never self-occlude
      float dzx = 0.5 * ( linZ( vUv + vec2( uTexel.x, 0.0 ) ) - linZ( vUv - vec2( uTexel.x, 0.0 ) ) );
      float dzy = 0.5 * ( linZ( vUv + vec2( 0.0, uTexel.y ) ) - linZ( vUv - vec2( 0.0, uTexel.y ) ) );
      float slopeLim = 0.35 * zc;
      dzx = clamp( dzx, -slopeLim, slopeLim );
      dzy = clamp( dzy, -slopeLim, slopeLim );

      float occ = 0.0;
      float maxRange = clamp( 0.55 + zc * 0.04, 0.55, 2.2 );
      float bias = 0.04 + zc * 0.004;

      vec2 dirs[8];
      dirs[0] = vec2( 0.92,  0.38 ) * 0.45;
      dirs[1] = vec2(-0.38,  0.92 ) * 0.65;
      dirs[2] = vec2(-0.92, -0.38 ) * 0.85;
      dirs[3] = vec2( 0.38, -0.92 ) * 1.00;
      dirs[4] = vec2( 0.71, -0.71 ) * 0.52;
      dirs[5] = vec2(-0.71, -0.71 ) * 0.78;
      dirs[6] = vec2(-0.71,  0.71 ) * 0.95;
      dirs[7] = vec2( 0.71,  0.71 ) * 0.36;

      for ( int i = 0; i < 8; i++ ) {
        vec2 offPx = rot * dirs[i] * radPx;
        vec2 suv = vUv + offPx * uTexel;
        float zs = linZ( suv );
        // Compare against local tangent plane depth
        float zPlane = zc + dzx * offPx.x + dzy * offPx.y;
        float diff = zPlane - zs;
        if ( diff > bias && diff < maxRange ) {
          float fall = 1.0 - smoothstep( maxRange * 0.45, maxRange, diff );
          occ += fall;
        }
      }
      float fade = 1.0 - smoothstep( 45.0, 110.0, zc );
      float ao = 1.0 - clamp( ( occ / 8.0 ) * 1.15 * fade, 0.0, 0.52 );
      gl_FragColor = vec4( ao, zc / 120.0, 0.0, 1.0 );
    }
  `,
};

const AO_BLUR_SHADER = {
  uniforms: {
    tAo: { value: null },
    uTexel: { value: new THREE.Vector2() },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D tAo;
    uniform vec2 uTexel;
    varying vec2 vUv;
    void main() {
      vec2 c = texture2D( tAo, vUv ).rg;
      float sum = c.r * 2.0;
      float wsum = 2.0;
      for ( int x = -1; x <= 1; x++ ) {
        for ( int y = -1; y <= 1; y++ ) {
          if ( x == 0 && y == 0 ) continue;
          vec2 s = texture2D( tAo, vUv + vec2( float( x ), float( y ) ) * uTexel * 1.5 ).rg;
          float w = exp( -abs( s.g - c.g ) * 45.0 );
          sum += s.r * w;
          wsum += w;
        }
      }
      gl_FragColor = vec4( vec3( sum / wsum ), 1.0 );
    }
  `,
};

/* Quarter-res radial crepuscular sun shafts masked by open sky depth. */
const GODRAY_SHADER = {
  uniforms: {
    tDepth: { value: null },
    uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
    uNear: { value: 0.15 },
    uFar: { value: 1600 },
    uSkyDepth: { value: 680.0 },
    uStrength: { value: 0.0 },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDepth;
    uniform vec2 uSunUV;
    uniform float uNear, uFar, uSkyDepth, uStrength;
    varying vec2 vUv;

    float skyMask( vec2 uv ) {
      if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) return 0.0;
      float d = -perspectiveDepthToViewZ( texture2D( tDepth, uv ).x, uNear, uFar );
      return step( uSkyDepth, d );
    }

    void main() {
      if ( uStrength <= 0.005 ) { gl_FragColor = vec4( 0.0 ); return; }
      vec2 delta = ( vUv - uSunUV ) * ( 0.85 / 12.0 );
      vec2 uv = vUv;
      float illum = 0.0;
      float decay = 1.0;
      for ( int i = 0; i < 12; i++ ) {
        uv -= delta;
        illum += skyMask( uv ) * decay;
        decay *= 0.86;
      }
      float dist = length( ( vUv - uSunUV ) * vec2( 1.6, 1.0 ) );
      float cone = exp( -dist * 2.1 );
      float shafts = ( illum / 6.5 ) * cone * uStrength;
      gl_FragColor = vec4( vec3( shafts ), 1.0 );
    }
  `,
};

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tAo: { value: null },
    tBloom: { value: null },
    tBloomWide: { value: null },
    tRays: { value: null },
    uAoStrength: { value: 0.82 },
    uAoTint: { value: new THREE.Color(0x556280) },
    uShadowTint: { value: new THREE.Color(0xb4bccb) },
    uLightTint: { value: new THREE.Color(0xfff8ee) },
    uRayTint: { value: new THREE.Color(0xffe0a8) },
    uSaturation: { value: 1.05 },
    uLift: { value: 0.024 },
    uVignette: { value: 0.17 },
    uWarmth: { value: 0.035 },
    uExposure: { value: 1.0 },
    uTime: { value: 0 },
    uGrain: { value: 0.016 },
    uBloom: { value: 0.0 },
    uGradeOn: { value: 1.0 },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse, tAo, tBloom, tBloomWide, tRays;
    uniform float uBloom, uAoStrength, uGradeOn;
    uniform vec3 uShadowTint, uLightTint, uAoTint, uRayTint;
    uniform float uSaturation, uLift, uVignette, uWarmth, uExposure, uTime, uGrain;
    varying vec2 vUv;

    vec3 linearToSRGB( vec3 c ) {
      return mix( c * 12.92, 1.055 * pow( max( c, vec3( 0.0031308 ) ), vec3( 1.0 / 2.4 ) ) - 0.055,
                  step( 0.0031308, c ) );
    }
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {
      vec3 c = texture2D( tDiffuse, vUv ).rgb;
      float ao = mix( 1.0, texture2D( tAo, vUv ).r, uAoStrength );
      c *= mix( uAoTint, vec3( 1.0 ), ao );

      c *= uExposure;
      c += ( texture2D( tBloom, vUv ).rgb * 0.55 + texture2D( tBloomWide, vUv ).rgb * 0.45 ) * uBloom;
      c += uRayTint * texture2D( tRays, vUv ).r * 0.55;

      if ( uGradeOn > 0.5 ) {
        float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );

        // split tone: cool steppe-sky darks, warm evening lights
        float k = smoothstep( 0.02, 0.62, l );
        c *= mix( uShadowTint, uLightTint, k );
        c += vec3( uWarmth, uWarmth * 0.52, -uWarmth * 0.1 ) * l * 0.42;
        c += uLift * ( 1.0 - k ) * vec3( 0.94, 0.96, 1.02 );

        // soft shoulder so sunlit walls & HDR lamps keep colour instead of clipping white
        c = c / ( 1.0 + max( c - 0.84, 0.0 ) * 0.78 );

        float l2 = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
        c = mix( vec3( l2 ), c, uSaturation );

        float r = length( vUv - 0.5 ) * 1.42;
        c *= 1.0 - uVignette * pow( clamp( r, 0.0, 1.0 ), 2.4 );
      }

      vec3 outc = linearToSRGB( max( c, vec3( 0.0 ) ) );
      if ( uGradeOn > 0.5 ) {
        outc += ( hash12( gl_FragCoord.xy + fract( uTime ) * 91.7 ) - 0.5 ) * uGrain;
      }
      gl_FragColor = vec4( outc, 1.0 );
    }
  `,
};

/* Unclamped HDR soft-knee bright pass: HDR lamps, headlights, glowing windows
 * and the evening sun bloom generously while sunlit cream walls stay crisp. */
const BRIGHT_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: 0.78 },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    uniform float uThreshold;
    varying vec2 vUv;
    void main() {
      vec2 o = uTexel * 1.5;
      vec3 c = ( texture2D( tDiffuse, vUv + vec2( -o.x, -o.y ) ).rgb + texture2D( tDiffuse, vUv + vec2( o.x, -o.y ) ).rgb
               + texture2D( tDiffuse, vUv + vec2( -o.x, o.y ) ).rgb + texture2D( tDiffuse, vUv + vec2( o.x, o.y ) ).rgb ) * 0.25;
      float l = max( c.r, max( c.g, c.b ) );
      float knee = smoothstep( uThreshold * 0.78, uThreshold * 1.18, l );
      float excess = max( l - uThreshold * 0.72, 0.0 );
      // Preserve HDR excess (clamped safely at 4.0 to avoid fireflies)
      float weight = min( knee * excess / max( l, 1e-4 ), 3.5 );
      gl_FragColor = vec4( c * weight, 1.0 );
    }
  `,
};

const BLUR_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uDir: { value: new THREE.Vector2() },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uDir;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D( tDiffuse, vUv ).rgb * 0.2270;
      c += ( texture2D( tDiffuse, vUv + uDir * 1.3846 ).rgb + texture2D( tDiffuse, vUv - uDir * 1.3846 ).rgb ) * 0.3162;
      c += ( texture2D( tDiffuse, vUv + uDir * 3.2308 ).rgb + texture2D( tDiffuse, vUv - uDir * 3.2308 ).rgb ) * 0.0703;
      gl_FragColor = vec4( c, 1.0 );
    }
  `,
};

const FXAA_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTexel: { value: new THREE.Vector2() },
  },
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    varying vec2 vUv;
    float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }
    void main() {
      vec3 cM = texture2D( tDiffuse, vUv ).rgb;
      vec3 cNW = texture2D( tDiffuse, vUv + vec2( -uTexel.x, -uTexel.y ) ).rgb;
      vec3 cNE = texture2D( tDiffuse, vUv + vec2(  uTexel.x, -uTexel.y ) ).rgb;
      vec3 cSW = texture2D( tDiffuse, vUv + vec2( -uTexel.x,  uTexel.y ) ).rgb;
      vec3 cSE = texture2D( tDiffuse, vUv + vec2(  uTexel.x,  uTexel.y ) ).rgb;
      float lM = luma( cM ), lNW = luma( cNW ), lNE = luma( cNE ), lSW = luma( cSW ), lSE = luma( cSE );
      float lMin = min( lM, min( min( lNW, lNE ), min( lSW, lSE ) ) );
      float lMax = max( lM, max( max( lNW, lNE ), max( lSW, lSE ) ) );
      vec2 dir = vec2( -( ( lNW + lNE ) - ( lSW + lSE ) ), ( ( lNW + lSW ) - ( lNE + lSE ) ) );
      float reduce = max( ( lNW + lNE + lSW + lSE ) * 0.25 * 0.18, 1.0 / 128.0 );
      float rcp = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + reduce );
      dir = clamp( dir * rcp, vec2( -8.0 ), vec2( 8.0 ) ) * uTexel;
      vec3 rgbA = 0.5 * ( texture2D( tDiffuse, vUv + dir * ( 1.0 / 3.0 - 0.5 ) ).rgb +
                          texture2D( tDiffuse, vUv + dir * ( 2.0 / 3.0 - 0.5 ) ).rgb );
      vec3 rgbB = rgbA * 0.5 + 0.25 * ( texture2D( tDiffuse, vUv - dir * 0.5 ).rgb +
                                        texture2D( tDiffuse, vUv + dir * 0.5 ).rgb );
      float lB = luma( rgbB );
      gl_FragColor = vec4( ( lB < lMin || lB > lMax ) ? rgbA : rgbB, 1.0 );
    }
  `,
};

function makeQuad(def) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(def.uniforms),
    vertexShader: def.vertexShader,
    fragmentShader: def.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  return { quad: new FullScreenQuad(mat), mat };
}

const _sunWorld = new THREE.Vector3();
const _camFwd = new THREE.Vector3();

export class Pipeline {
  constructor(renderer, scene, camera, { pixelBudget = 4.2e6 } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.pixelBudget = pixelBudget;
    this.size = new THREE.Vector2(1, 1);
    this.forceScale = 0;
    this.quality = 1;

    const opts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      colorSpace: THREE.NoColorSpace,
    };
    this.rtScene = new THREE.WebGLRenderTarget(2, 2, opts);
    this.rtScene.depthTexture = new THREE.DepthTexture(2, 2);
    this.rtScene.depthTexture.format = THREE.DepthFormat;
    this.rtScene.depthTexture.type = THREE.UnsignedIntType;
    this.rtScene.depthTexture.minFilter = THREE.NearestFilter;
    this.rtScene.depthTexture.magFilter = THREE.NearestFilter;
    this.rtA = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
    this.rtB = new THREE.WebGLRenderTarget(2, 2, { ...opts, type: THREE.UnsignedByteType, depthBuffer: false });

    this.rtAoA = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
    this.rtAoB = new THREE.WebGLRenderTarget(2, 2, { ...opts, type: THREE.UnsignedByteType, depthBuffer: false });

    this.rtGlowA = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
    this.rtGlowB = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
    this.rtGlowC = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });
    this.rtGlowD = new THREE.WebGLRenderTarget(2, 2, { ...opts, depthBuffer: false });

    this.rtRaysA = new THREE.WebGLRenderTarget(2, 2, { ...opts, type: THREE.UnsignedByteType, depthBuffer: false });

    this.ink = makeQuad(INK_SHADER);
    this.ao = makeQuad(AO_SHADER);
    this.aoBlur = makeQuad(AO_BLUR_SHADER);
    this.godray = makeQuad(GODRAY_SHADER);
    this.grade = makeQuad(GRADE_SHADER);
    this.fxaa = makeQuad(FXAA_SHADER);
    this.bright = makeQuad(BRIGHT_SHADER);
    this.blur = makeQuad(BLUR_SHADER);

    this.bloomStrength = 0.30;
    this.godrayStrength = 0.24;
    this.sunDir = new THREE.Vector3(-0.84, 0.47, 0.2).normalize();

    this.ink.mat.uniforms.tDepth.value = this.rtScene.depthTexture;
    this.ao.mat.uniforms.tDepth.value = this.rtScene.depthTexture;
    this.godray.mat.uniforms.tDepth.value = this.rtScene.depthTexture;

    this.enabled = { ink: true, ao: true, grade: true, fxaa: true, bloom: true, godrays: true };
    this.sceneInfo = { calls: 0, triangles: 0 };
  }

  applyTime(tod) {
    const g = this.grade.mat.uniforms;
    g.uShadowTint.value.copy(tod.gradeShadow);
    g.uLightTint.value.copy(tod.gradeLight);
    g.uAoTint.value.copy(tod.shadowTint).multiplyScalar(0.76);
    g.uRayTint.value.copy(tod.sunGlow);
    g.uWarmth.value = tod.warmth;
    g.uExposure.value = tod.exposure;
    this.bloomStrength = tod.bloom;
    this.godrayStrength = tod.godrays;
    this.sunDir.copy(tod.sunDir);
    // Keep night bloom threshold slightly lower so streetlights and apartment windows glow lushly
    this.bright.mat.uniforms.uThreshold.value = 0.80 - tod.night * 0.24;
    // Soften ink strength slightly at deep night so silhouettes stay painterly, not chalky
    this.ink.mat.uniforms.uStrength.value = 0.82 - tod.night * 0.24;
  }

  setSize(w, h) {
    const dpr = window.devicePixelRatio || 1;
    let scale = this.forceScale || (dpr < 1.5 ? 1.35 : Math.min(dpr, 2));
    scale *= this.quality;
    if (w * h * scale * scale > this.pixelBudget) {
      scale = Math.max(0.75, Math.sqrt(this.pixelBudget / (w * h)));
    }
    this.scale = scale;
    const rw = Math.max(2, Math.floor(w * scale));
    const rh = Math.max(2, Math.floor(h * scale));
    this.size.set(rw, rh);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, true);
    this.rtScene.setSize(rw, rh);
    this.rtA.setSize(rw, rh);
    this.rtB.setSize(rw, rh);

    const aow = Math.max(2, Math.floor(rw / 2)), aoh = Math.max(2, Math.floor(rh / 2));
    this.rtAoA.setSize(aow, aoh);
    this.rtAoB.setSize(aow, aoh);
    this.ao.mat.uniforms.uTexel.value.set(1 / aow, 1 / aoh);
    this.aoBlur.mat.uniforms.uTexel.value.set(1 / aow, 1 / aoh);
    this.ao.mat.uniforms.uNear.value = this.camera.near;
    this.ao.mat.uniforms.uFar.value = this.camera.far;

    const gw = Math.max(2, Math.floor(rw / 4)), gh = Math.max(2, Math.floor(rh / 4));
    this.rtGlowA.setSize(gw, gh);
    this.rtGlowB.setSize(gw, gh);
    this.rtRaysA.setSize(gw, gh);
    const gw2 = Math.max(2, Math.floor(rw / 8)), gh2 = Math.max(2, Math.floor(rh / 8));
    this.rtGlowC.setSize(gw2, gh2);
    this.rtGlowD.setSize(gw2, gh2);

    this.bright.mat.uniforms.uTexel.value.set(1 / rw, 1 / rh);
    this.glowTexel = new THREE.Vector2(1 / gw, 1 / gh);
    this.glowTexel2 = new THREE.Vector2(1 / gw2, 1 / gh2);
    this.godray.mat.uniforms.uNear.value = this.camera.near;
    this.godray.mat.uniforms.uFar.value = this.camera.far;

    const texel = new THREE.Vector2(1 / rw, 1 / rh);
    this.ink.mat.uniforms.uTexel.value.copy(texel);
    this.fxaa.mat.uniforms.uTexel.value.copy(texel);
    this.ink.mat.uniforms.uNear.value = this.camera.near;
    this.ink.mat.uniforms.uFar.value = this.camera.far;
    this.ink.mat.uniforms.uThickness.value = 0.9 + 0.45 * scale;
  }

  render(time = 0) {
    const r = this.renderer;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(this.scene, this.camera);
    this.sceneInfo = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    let src = this.rtScene.texture;

    if (this.enabled.ink) {
      this.ink.mat.uniforms.tDiffuse.value = src;
      r.setRenderTarget(this.rtA);
      this.ink.quad.render(r);
      src = this.rtA.texture;
    }

    const g = this.grade.mat.uniforms;

    // Half-res stylized depth AO
    if (this.enabled.ao) {
      r.setRenderTarget(this.rtAoA);
      this.ao.quad.render(r);
      this.aoBlur.mat.uniforms.tAo.value = this.rtAoA.texture;
      r.setRenderTarget(this.rtAoB);
      this.aoBlur.quad.render(r);
      g.tAo.value = this.rtAoB.texture;
      g.uAoStrength.value = 0.78;
    } else {
      g.tAo.value = this.rtAoB.texture;
      g.uAoStrength.value = 0.0;
    }

    // Dual-tier HDR bloom (1/4 res + 1/8 res)
    if (this.enabled.bloom && this.bloomStrength > 0) {
      this.bright.mat.uniforms.tDiffuse.value = this.rtScene.texture;
      r.setRenderTarget(this.rtGlowA);
      this.bright.quad.render(r);
      const b = this.blur.mat.uniforms;
      b.tDiffuse.value = this.rtGlowA.texture;
      b.uDir.value.set(this.glowTexel.x * 1.6, 0);
      r.setRenderTarget(this.rtGlowB);
      this.blur.quad.render(r);
      b.tDiffuse.value = this.rtGlowB.texture;
      b.uDir.value.set(0, this.glowTexel.y * 1.6);
      r.setRenderTarget(this.rtGlowA);
      this.blur.quad.render(r);

      // Wide 1/8-res halo pass
      b.tDiffuse.value = this.rtGlowA.texture;
      b.uDir.value.set(this.glowTexel2.x * 2.1, 0);
      r.setRenderTarget(this.rtGlowC);
      this.blur.quad.render(r);
      b.tDiffuse.value = this.rtGlowC.texture;
      b.uDir.value.set(0, this.glowTexel2.y * 2.1);
      r.setRenderTarget(this.rtGlowD);
      this.blur.quad.render(r);

      g.tBloom.value = this.rtGlowA.texture;
      g.tBloomWide.value = this.rtGlowD.texture;
      g.uBloom.value = this.bloomStrength;
    } else {
      g.tBloom.value = this.rtGlowA.texture;
      g.tBloomWide.value = this.rtGlowD.texture;
      g.uBloom.value = 0;
    }

    // Crepuscular sun shafts (when looking toward the low evening/sunset sun)
    let rayVis = 0;
    if (this.enabled.godrays && this.godrayStrength > 0.01 && this.sunDir.y > -0.02) {
      this.camera.getWorldDirection(_camFwd);
      const facing = _camFwd.dot(this.sunDir);
      if (facing > 0.15) {
        _sunWorld.copy(this.camera.position).addScaledVector(this.sunDir, 500);
        _sunWorld.project(this.camera);
        this.godray.mat.uniforms.uSunUV.value.set(_sunWorld.x * 0.5 + 0.5, _sunWorld.y * 0.5 + 0.5);
        rayVis = THREE.MathUtils.smoothstep(facing, 0.15, 0.72) * this.godrayStrength;
      }
    }
    this.godray.mat.uniforms.uStrength.value = rayVis;
    r.setRenderTarget(this.rtRaysA);
    this.godray.quad.render(r);
    g.tRays.value = this.rtRaysA.texture;

    g.tDiffuse.value = src;
    g.uTime.value = time;
    g.uGradeOn.value = this.enabled.grade ? 1.0 : 0.0;

    r.setRenderTarget(this.enabled.fxaa ? this.rtB : null);
    this.grade.quad.render(r);

    if (this.enabled.fxaa) {
      this.fxaa.mat.uniforms.tDiffuse.value = this.rtB.texture;
      r.setRenderTarget(null);
      this.fxaa.quad.render(r);
    }
    r.setRenderTarget(null);
  }
}

import * as THREE from 'three';
import { PAL } from './palette.js';

/* ------------------------------------------------------------------ *
 * Materials.
 *
 * The look is "cartoony but realistic": real proportions, simplified
 * shapes, flat colour with a few soft light bands, and shadow sides that
 * lean toward the cool blue-grey of a clear steppe sky instead of simply
 * going darker. Three things are patched into three.js's toon shader:
 *
 *   1. Shadow tint. The darker light bands are multiplied toward
 *      `uShadowTint`, so a wall in its own shade is blue-grey, not black.
 *      (Technique adapted from Sakura Crossing, MIT licence.)
 *   2. Grime. A two-octave world-space value noise nudges the base colour
 *      by a few percent, so a 60 m panel facade is not one flat RGB.
 *   3. Dirt line. Vertical surfaces darken and warm toward the ground,
 *      the dusty skirt every wall in a steppe town has.
 *
 * Everything static is batched with vertex colours (see batch.js), so the
 * whole town shares a small number of these programs.
 * ------------------------------------------------------------------ */

const RAMPS = {
  2: [110, 255],
  3: [100, 178, 255],
  4: [88, 150, 212, 255],
  5: [80, 128, 176, 220, 255],
  // high-key ramps, for pale masses (foliage canopies, fluff) that must
  // stay light on their shadow side
  soft: [176, 226, 255],
  // many small steps: close to smooth, for big curved things
  smooth: [70, 100, 130, 160, 190, 215, 238, 255],
  // statues: five steps with a lifted shadow end, so a dark bronze face
  // on the shade side of a monument still shows its nose and brow
  statue: [108, 132, 156, 180, 204, 230, 255],
};

const rampCache = new Map();

export function gradientMap(bands = 4) {
  if (rampCache.has(bands)) return rampCache.get(bands);
  const stops = RAMPS[bands] || RAMPS[4];
  const data = new Uint8Array(stops.length * 4);
  stops.forEach((s, i) => {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = s;
    data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, stops.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  rampCache.set(bands, tex);
  return tex;
}

export const GLOBAL_UNIFORMS = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  uShadowTintGlobal: { value: new THREE.Color(PAL.shadowTint) },
  uSkyReflect: { value: new THREE.Color(PAL.skyMid) },
};

const TOON_CHUNK = 'lights_toon_pars_fragment';
const TOON_LINE =
  'vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;';
const TOON_PATCH = `
	vec3 celBand = getGradientIrradiance( geometryNormal, directLight.direction );
	vec3 irradiance = celBand * mix( uShadowTint * uShadowTintGlobal / vec3(0.435, 0.486, 0.604), vec3( 1.0 ), celBand ) * directLight.color;`;

const src = THREE.ShaderChunk[TOON_CHUNK];
const PATCH_OK = !!src && src.includes(TOON_LINE);
const PATCHED_CHUNK = PATCH_OK
  ? 'uniform vec3 uShadowTint;\nuniform vec3 uShadowTintGlobal;\n' + src.replace(TOON_LINE, TOON_PATCH)
  : src;
if (!PATCH_OK) console.warn('[toon] toon chunk changed; shadow tint disabled');

const NOISE_GLSL = /* glsl */ `
  varying vec3 vCWorld;
  uniform float uGrime;
  uniform float uDirt;
  uniform float uDirtH;
  uniform float uNight;
  uniform float uTime;
  uniform float uGloss;
  uniform float uNightWin;
  uniform vec3 uSkyReflect;
  float cHash( vec3 p ) {
    p = fract( p * 0.3183099 + 0.1 );
    p *= 17.0;
    return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
  }
  float cNoise( vec3 x ) {
    vec3 i = floor( x );
    vec3 f = fract( x );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( mix( cHash( i ), cHash( i + vec3( 1, 0, 0 ) ), f.x ),
           mix( cHash( i + vec3( 0, 1, 0 ) ), cHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( cHash( i + vec3( 0, 0, 1 ) ), cHash( i + vec3( 1, 0, 1 ) ), f.x ),
           mix( cHash( i + vec3( 0, 1, 1 ) ), cHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
      f.z );
  }
`;

const GRIME_FRAG = /* glsl */ `
  #include <color_fragment>
  {
    float camD = length( vCWorld - cameraPosition );
    float gFade = 1.0 - smoothstep( 55.0, 190.0, camD );
    if ( uGrime > 0.001 && gFade > 0.01 ) {
      float gN = cNoise( vCWorld * 0.31 ) * 0.62 + cNoise( vCWorld * 2.7 ) * 0.38;
      diffuseColor.rgb *= 1.0 + uGrime * gFade * ( gN - 0.5 ) * 2.0;
    }
    if ( uDirt > 0.001 ) {
      float gD = 1.0 - smoothstep( 0.0, uDirtH, vCWorld.y );
      diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.80, 0.74, 0.66 ), gD * uDirt );
    }
  }
`;

const EMISSIVE_PATCH = /* glsl */ `
  #include <emissivemap_fragment>
  if ( uNightWin > 0.5 && uNight > 0.02 ) {
    // Identify cool/dark window glass panes vs bright plaster/white frames/warm wood
    float lum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
    float coolGlass = smoothstep( -0.02, 0.03, diffuseColor.b - diffuseColor.r * 0.92 );
    float glassMask = smoothstep( 0.38, 0.14, lum ) * coolGlass;
    if ( glassMask > 0.01 ) {
      // One room hash per apartment bay (~3.0m wide x 2.8m storey)
      vec3 cell = floor( vec3( vCWorld.x * 0.34, vCWorld.y / 2.8, vCWorld.z * 0.34 ) );
      float h1 = cHash( cell + vec3( 1.7, 3.1, 7.3 ) );
      float h2 = cHash( cell + vec3( 9.2, 0.4, 2.9 ) );
      float threshold = mix( 0.93, 0.48, uNight );
      float lit = step( threshold, h1 ) * step( 1.6, vCWorld.y );
      if ( lit > 0.5 ) {
        float tv = step( 0.86, h2 );
        float flick = 0.90 + 0.10 * sin( uTime * ( 5.5 + h1 * 9.0 ) + h2 * 31.0 );
        vec3 warmCol = mix( vec3( 1.48, 1.02, 0.44 ), vec3( 1.35, 1.16, 0.76 ), h2 );
        vec3 tvCol = vec3( 0.56, 0.82, 1.28 ) * flick;
        vec3 winCol = mix( warmCol, tvCol, tv );
        float ramp = smoothstep( 0.04, 0.55, uNight );
        totalEmissiveRadiance += winCol * glassMask * ramp * ( 0.82 + 0.35 * uNight );
      }
    }
  }
  if ( uGloss > 0.01 ) {
    float fr = pow( 1.0 - max( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0 ), 3.2 );
    float celFr = step( 0.36, fr ) * 0.65 + smoothstep( 0.18, 0.55, fr ) * 0.35;
    totalEmissiveRadiance += uSkyReflect * celFr * uGloss * ( 0.24 - 0.14 * uNight );
  }
`;

const WORLD_VERT = /* glsl */ `
  #include <project_vertex>
  {
    vec4 cw = vec4( transformed, 1.0 );
    #ifdef USE_INSTANCING
      cw = instanceMatrix * cw;
    #endif
    vCWorld = ( modelMatrix * cw ).xyz;
  }
`;

function patchMaterial(mat, { tint, grime, dirt, dirtH, gloss = 0, nightWindows = false }) {
  const uTint = { value: new THREE.Color(tint) };
  const uGrime = { value: grime };
  const uDirt = { value: dirt };
  const uDirtH = { value: dirtH };
  const uGloss = { value: gloss };
  const uNightWin = { value: nightWindows ? 1 : 0 };
  mat.userData.uniforms = { uShadowTint: uTint, uGrime, uDirt, uDirtH, uGloss, uNightWin };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShadowTint = uTint;
    shader.uniforms.uShadowTintGlobal = GLOBAL_UNIFORMS.uShadowTintGlobal;
    shader.uniforms.uGrime = uGrime;
    shader.uniforms.uDirt = uDirt;
    shader.uniforms.uDirtH = uDirtH;
    shader.uniforms.uNight = GLOBAL_UNIFORMS.uNight;
    shader.uniforms.uTime = GLOBAL_UNIFORMS.uTime;
    shader.uniforms.uGloss = uGloss;
    shader.uniforms.uNightWin = uNightWin;
    shader.uniforms.uSkyReflect = GLOBAL_UNIFORMS.uSkyReflect;
    shader.vertexShader = 'varying vec3 vCWorld;\n' +
      shader.vertexShader.replace('#include <project_vertex>', WORLD_VERT);
    shader.fragmentShader = NOISE_GLSL + shader.fragmentShader
      .replace(`#include <${TOON_CHUNK}>`, PATCHED_CHUNK)
      .replace('#include <color_fragment>', GRIME_FRAG)
      .replace('#include <emissivemap_fragment>', EMISSIVE_PATCH);
  };
  mat.customProgramCacheKey = () => 'cel3';
  return mat;
}

const celCache = new Map();

/**
 * Cel material factory. Results are cached by parameter signature.
 *
 * @param {object} o
 * @param {number} [o.color=0xffffff]  base colour (sRGB hex); with
 *   `vertexColors` it multiplies the vertex colour, so leave it white.
 * @param {number|string} [o.bands=4]  ramp key, see RAMPS
 * @param {number} [o.grime=0.05]  world-noise strength, 0 turns it off
 * @param {number} [o.dirt=0.35]   dusty skirt strength near y = 0
 */
export function cel(o = {}) {
  const {
    color = 0xffffff,
    bands = 4,
    tint = PAL.shadowTint,
    flat: flatShading = true,   // kept for the cache key; boxes carry split normals anyway
    map = null,
    emissive = 0x000000,
    emissiveIntensity = 1,
    transparent = false,
    opacity = 1,
    side = THREE.FrontSide,
    alphaTest = 0,
    depthWrite = null,
    fog = true,
    vertexColors = false,
    grime = 0.05,
    dirt = 0.35,
    dirtH = 0.9,
    gloss = 0,
    nightWindows = false,
    polygonOffset = 0,
    cache = true,
  } = o;

  const key = cache && !map
    ? [color, bands, tint, flatShading, emissive, emissiveIntensity, transparent, opacity,
      side, alphaTest, depthWrite, fog, vertexColors, grime, dirt, dirtH, gloss, nightWindows, polygonOffset].join('|')
    : null;
  if (key && celCache.has(key)) return celCache.get(key);

  const mat = new THREE.MeshToonMaterial({
    color,
    gradientMap: gradientMap(bands),
    map,
    transparent,
    opacity,
    side,
    alphaTest,
    fog,
    vertexColors,
    emissive,
    emissiveIntensity,
  });
  if (depthWrite !== null) mat.depthWrite = depthWrite;
  if (polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -polygonOffset;
    mat.polygonOffsetUnits = -polygonOffset;
  }
  patchMaterial(mat, { tint, grime, dirt, dirtH, gloss, nightWindows });
  if (key) celCache.set(key, mat);
  return mat;
}

const flatCache = new Map();

/** Unlit flat colour: sky, glass, lamps, signs that should not shade. */
export function flat(o = {}) {
  const {
    color = 0xffffff,
    map = null,
    transparent = false,
    opacity = 1,
    side = THREE.FrontSide,
    alphaTest = 0,
    depthWrite = null,
    fog = true,
    vertexColors = false,
    polygonOffset = 0,
    cache = true,
  } = o;
  const key = cache && !map
    ? [color, transparent, opacity, side, alphaTest, depthWrite, fog, vertexColors, polygonOffset].join('|')
    : null;
  if (key && flatCache.has(key)) return flatCache.get(key);
  const mat = new THREE.MeshBasicMaterial({
    color, map, transparent, opacity, side, alphaTest, fog, vertexColors,
  });
  if (depthWrite !== null) mat.depthWrite = depthWrite;
  if (polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -polygonOffset;
    mat.polygonOffsetUnits = -polygonOffset;
  }
  if (key) flatCache.set(key, mat);
  return mat;
}

/**
 * Material shorthands used by the batcher. `MAT.solid` is the workhorse:
 * vertex-coloured cel, so any number of differently painted parts merge
 * into one draw call.
 */
let glowMatCached = null;
function getGlowMat() {
  if (glowMatCached) return glowMatCached;
  const m = flat({ vertexColors: true, fog: true, cache: false });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = GLOBAL_UNIFORMS.uNight;
    shader.fragmentShader = 'uniform float uNight;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `outgoingLight *= mix( vec3( 1.0 ), vec3( 2.35, 1.95, 1.45 ), uNight );\n#include <opaque_fragment>`
    );
  };
  m.customProgramCacheKey = () => 'glow-night';
  glowMatCached = m;
  return m;
}

export const MAT = {
  get solid() { return cel({ vertexColors: true }); },
  get solidClean() { return cel({ vertexColors: true, grime: 0.02, dirt: 0 }); },
  get ground() { return cel({ vertexColors: true, grime: 0.07, dirt: 0, bands: 3 }); },
  get foliage() { return cel({ vertexColors: true, bands: 'soft', grime: 0.09, dirt: 0, flat: false }); },
  get glass() { return flat({ vertexColors: true }); },
  get glow() { return getGlowMat(); },
  get decal() { return cel({ vertexColors: true, grime: 0.06, dirt: 0, bands: 3, polygonOffset: 2 }); },
  get ink() { return flat({ color: PAL.ink }); },
};

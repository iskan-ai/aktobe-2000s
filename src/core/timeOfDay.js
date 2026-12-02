import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 * Dynamic June Time-of-Day for Aktobe (50.3° N, June 15, 2007).
 *
 * Interpolates smoothly between key hours:
 *   14:30  Bright steppe afternoon
 *   18:45  Warm June evening (default start, faithful to Aktobe 1.0)
 *   20:25  Pink-amber Kazakh steppe sunset (research.md photo c36)
 *   21:35  Deep blue twilight (lamps & apartment windows ignite)
 *   23:00  Warm summer night under steppe stars
 *   05:30  Cool dawn
 *
 * Exposes presets for KeyK cycling and `evalTimeOfDay(hour)` returning
 * interpolated sky, light, fog, grade, night-factor, and sun vector.
 * ------------------------------------------------------------------ */

const c = (hex) => new THREE.Color(hex);

const KEYS = [
  {
    h: 0.0,
    sunEl: -18, sunAz: 165,
    skyTop: c(0x0c1528), skyMid: c(0x16243d), skyHaze: c(0x212c42),
    sunGlow: c(0x3a4a6e), gold: c(0x2d3a55), fog: c(0x1b2438),
    sun: c(0x7c96c4), sunInt: 0.32,
    fill: c(0x344a72), fillInt: 0.35,
    bounce: c(0x2b3042), bounceInt: 0.12,
    hemiSky: c(0x364a72), hemiGround: c(0x23242f), hemiInt: 0.72,
    shadowTint: c(0x313c5e),
    gradeShadow: c(0x8e9fc4), gradeLight: c(0xe4ecfc),
    warmth: -0.005, exposure: 0.96, bloom: 0.54, godrays: 0.0,
    night: 1.0, stars: 1.0,
  },
  {
    h: 5.5,
    sunEl: 6, sunAz: 55,
    skyTop: c(0x4a76b0), skyMid: c(0x9ab4d2), skyHaze: c(0xe6ccb8),
    sunGlow: c(0xffe0b5), gold: c(0xf2b596), fog: c(0xd8c8ba),
    sun: c(0xffd9b0), sunInt: 1.55,
    fill: c(0x98b4dc), fillInt: 0.78,
    bounce: c(0xcfb89c), bounceInt: 0.22,
    hemiSky: c(0xb5cae8), hemiGround: c(0x8e8372), hemiInt: 0.88,
    shadowTint: c(0x69789c),
    gradeShadow: c(0xaab6cc), gradeLight: c(0xfff4e6),
    warmth: 0.03, exposure: 0.98, bloom: 0.36, godrays: 0.26,
    night: 0.18, stars: 0.05,
  },
  {
    h: 14.5,
    sunEl: 54, sunAz: 210,
    skyTop: c(0x3d7bc4), skyMid: c(0x8bb9e6), skyHaze: c(0xe4dfd2),
    sunGlow: c(0xfff8e6), gold: c(0xefe4cc), fog: c(0xdad8cc),
    sun: c(0xfff6e4), sunInt: 2.55,
    fill: c(0x9ec0e8), fillInt: 1.05,
    bounce: c(0xdcccaa), bounceInt: 0.34,
    hemiSky: c(0xcce0f8), hemiGround: c(0xa69b84), hemiInt: 1.12,
    shadowTint: c(0x6b7c9c),
    gradeShadow: c(0xb2bdd0), gradeLight: c(0xfffbf4),
    warmth: 0.015, exposure: 1.02, bloom: 0.22, godrays: 0.08,
    night: 0.0, stars: 0.0,
  },
  {
    // Default signature June evening (~18:45): matches Aktobe 1.0 SUN_DIR (-0.84, 0.47, 0.2)
    h: 18.75,
    sunEl: 28, sunAz: 256.6,
    skyTop: c(0x4f86c6), skyMid: c(0x92b9df), skyHaze: c(0xe3dccb),
    sunGlow: c(0xfff0cf), gold: c(0xf3cf96), fog: c(0xd8d4c6),
    sun: c(0xffeccc), sunInt: 2.35,
    fill: c(0xa8bedf), fillInt: 0.95,
    bounce: c(0xd9c9a8), bounceInt: 0.28,
    hemiSky: c(0xc3d6ef), hemiGround: c(0x9d937f), hemiInt: 1.05,
    shadowTint: c(0x6f7c9a),
    gradeShadow: c(0xb4bccb), gradeLight: c(0xfff8ee),
    warmth: 0.035, exposure: 1.0, bloom: 0.30, godrays: 0.24,
    night: 0.0, stars: 0.0,
  },
  {
    // Kazakh steppe sunset (pink-coral & violet altocumulus, research.md c36)
    h: 20.4,
    sunEl: 7.5, sunAz: 282,
    skyTop: c(0x3a4d84), skyMid: c(0x886c98), skyHaze: c(0xe49d7c),
    sunGlow: c(0xffba78), gold: c(0xf58c64), fog: c(0xcf9b86),
    sun: c(0xffa968), sunInt: 1.85,
    fill: c(0x7c86b8), fillInt: 0.72,
    bounce: c(0xc98b68), bounceInt: 0.22,
    hemiSky: c(0x9a8db8), hemiGround: c(0x7b635a), hemiInt: 0.85,
    shadowTint: c(0x555b84),
    gradeShadow: c(0x9e9ec0), gradeLight: c(0xffe6cc),
    warmth: 0.068, exposure: 0.96, bloom: 0.44, godrays: 0.42,
    night: 0.38, stars: 0.12,
  },
  {
    // Blue hour / warm Aktobe twilight
    h: 21.6,
    sunEl: -4, sunAz: 298,
    skyTop: c(0x162447), skyMid: c(0x2a3e6b), skyHaze: c(0x5e536b),
    sunGlow: c(0xba7862), gold: c(0x9e635b), fog: c(0x333c58),
    sun: c(0x8ca2cf), sunInt: 0.55,
    fill: c(0x465c8a), fillInt: 0.46,
    bounce: c(0x423d46), bounceInt: 0.16,
    hemiSky: c(0x4c6290), hemiGround: c(0x32303c), hemiInt: 0.78,
    shadowTint: c(0x3b4870),
    gradeShadow: c(0x94a3c8), gradeLight: c(0xf0ece6),
    warmth: 0.015, exposure: 0.96, bloom: 0.50, godrays: 0.04,
    night: 0.88, stars: 0.72,
  },
  {
    h: 24.0,
    sunEl: -18, sunAz: 165,
    skyTop: c(0x0c1528), skyMid: c(0x16243d), skyHaze: c(0x212c42),
    sunGlow: c(0x3a4a6e), gold: c(0x2d3a55), fog: c(0x1b2438),
    sun: c(0x7c96c4), sunInt: 0.32,
    fill: c(0x344a72), fillInt: 0.35,
    bounce: c(0x2b3042), bounceInt: 0.12,
    hemiSky: c(0x364a72), hemiGround: c(0x23242f), hemiInt: 0.72,
    shadowTint: c(0x313c5e),
    gradeShadow: c(0x8e9fc4), gradeLight: c(0xe4ecfc),
    warmth: -0.005, exposure: 0.96, bloom: 0.54, godrays: 0.0,
    night: 1.0, stars: 1.0,
  },
];

export const TOD_PRESETS = [
  { hour: 18.75, label: '18:45 · June evening' },
  { hour: 20.4,  label: '20:25 · Steppe sunset' },
  { hour: 21.6,  label: '21:35 · Aktobe twilight' },
  { hour: 22.8,  label: '22:50 · Summer night' },
  { hour: 14.5,  label: '14:30 · Steppe afternoon' },
];

const COLOR_KEYS = [
  'skyTop', 'skyMid', 'skyHaze', 'sunGlow', 'gold', 'fog',
  'sun', 'fill', 'bounce', 'hemiSky', 'hemiGround',
  'shadowTint', 'gradeShadow', 'gradeLight',
];
const NUM_KEYS = [
  'sunInt', 'fillInt', 'bounceInt', 'hemiInt',
  'warmth', 'exposure', 'bloom', 'godrays', 'night', 'stars',
];

function lerpAngleDeg(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

export function createTimeOfDayState() {
  const out = { hour: 18.75, sunDir: new THREE.Vector3(-0.84, 0.47, 0.2).normalize(), lightDir: new THREE.Vector3(-0.84, 0.47, 0.2).normalize() };
  for (const k of COLOR_KEYS) out[k] = new THREE.Color();
  for (const k of NUM_KEYS) out[k] = 0;
  return evalTimeOfDay(18.75, out);
}

/**
 * Evaluate all lighting/atmosphere parameters at `hour` (0..24) into `out`.
 * Note: At night, `lightDir` stays elevated (moonlight from SE) so shadows
 * never flip upside-down under the ground plane.
 */
export function evalTimeOfDay(rawHour, out) {
  const hour = ((rawHour % 24) + 24) % 24;
  out.hour = hour;
  let a = KEYS[0], b = KEYS[KEYS.length - 1];
  for (let i = 0; i < KEYS.length - 1; i++) {
    if (hour >= KEYS[i].h && hour <= KEYS[i + 1].h) {
      a = KEYS[i]; b = KEYS[i + 1];
      break;
    }
  }
  const span = Math.max(1e-4, b.h - a.h);
  const u = (hour - a.h) / span;
  // smoothstep keeps transitions velvety around sunset and twilight
  const t = u * u * (3 - 2 * u);

  for (const k of COLOR_KEYS) out[k].copy(a[k]).lerp(b[k], t);
  for (const k of NUM_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;

  const el = (a.sunEl + (b.sunEl - a.sunEl) * t) * Math.PI / 180;
  const az = lerpAngleDeg(a.sunAz, b.sunAz, t) * Math.PI / 180;
  // az 0 = north (-z), 90 = east (+x), 270 = west (-x)
  const cosEl = Math.cos(el);
  out.sunDir.set(Math.sin(az) * cosEl, Math.sin(el), -Math.cos(az) * cosEl).normalize();

  // Keep directional shadow caster above horizon: blend smoothly to high moonlight when sun sets
  if (el > 0.08) {
    out.lightDir.copy(out.sunDir);
  } else {
    const moonDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
    const k = THREE.MathUtils.clamp((0.08 - el) / 0.25, 0, 1);
    const clampedSun = out.sunDir.clone();
    clampedSun.y = Math.max(0.08, clampedSun.y);
    clampedSun.normalize();
    out.lightDir.copy(clampedSun).lerp(moonDir, k).normalize();
  }
  return out;
}

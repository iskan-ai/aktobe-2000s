/* ------------------------------------------------------------------ *
 * Sound 2.0 — 100% synthesised WebAudio (zero external audio files).
 *
 *   audio.play(name, { volume, rate, pos, maxDist, reverb, cabin })
 *   audio.loop(name, { volume, rate, pos, maxDist, reverb, cabin })
 *   audio.update(dt, camera, night)     spatial, Doppler & ambience
 *   audio.setInterior(on)               cabin muffle inside car/bus
 *   audio.setAcousticEnv({ reverb })    zone reverb (steppe / yard / bowl)
 *   audio.cabinBus                      unmuffled interior bus (car radio)
 * ------------------------------------------------------------------ */

const VOICES = {};
const LOOPS = {};

/** Register a one-shot voice: fn(ac, out, opts) plays into `out`. */
export function defineVoice(name, fn) { VOICES[name] = fn; }
/** Register a loop voice: fn(ac, out, opts) -> { set(params), stop() }. */
export function defineLoop(name, fn) { LOOPS[name] = fn; }

let NOISE = null;
/** Shared 2-second white noise buffer (avoids per-call GC allocations). */
export function sharedNoise(ac) {
  if (!NOISE || NOISE.sampleRate !== ac.sampleRate) {
    NOISE = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = NOISE.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return NOISE;
}

function noiseSrc(ac, loop = false) {
  const s = ac.createBufferSource();
  s.buffer = sharedNoise(ac);
  s.loop = loop;
  return s;
}

function env(ac, g, t0, a, peak, d) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
}

/** Algorithmic stereo outdoor/courtyard impulse response for ConvolverNode. */
function buildReverbIR(ac, secs = 1.65) {
  const len = Math.floor(ac.sampleRate * secs);
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / ac.sampleRate;
      const decay = Math.exp(-t * 3.1) * (t < 0.03 ? t / 0.03 : 1);
      // Warm early slapback around 55ms and 115ms (Soviet panel block walls)
      const slap = (Math.abs(t - 0.055 - ch * 0.009) < 0.006 ? 0.55 : 0)
                 + (Math.abs(t - 0.118 + ch * 0.011) < 0.008 ? 0.32 : 0);
      const raw = (Math.random() * 2 - 1) * (decay * 0.6 + slap);
      // Gentle 1-pole lowpass so reverb tail sounds airy and natural
      lp = lp * 0.72 + raw * 0.28;
      d[i] = lp;
    }
  }
  return ir;
}

/* ---------------- built-in voices ---------------- */

/** Surface-aware footsteps: asphalt, slab, dirt, grass, sand, metal, wood. */
defineVoice('step', (ac, out, { volume = 0.5, soft = false, surface = null }) => {
  const t = ac.currentTime;
  const surf = surface || (soft ? 'dirt' : 'asphalt');
  const s = noiseSrc(ac);
  const f = ac.createBiquadFilter();
  const g = ac.createGain();
  if (surf === 'metal') {
    // Footbridge / playground iron clang
    f.type = 'bandpass'; f.frequency.value = 1900 + Math.random() * 500; f.Q.value = 4.5;
    env(ac, g, t, 0.002, 0.24 * volume, 0.11);
    const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = 260 + Math.random() * 70;
    const og = ac.createGain(); env(ac, og, t, 0.002, 0.14 * volume, 0.12);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.14);
  } else if (surf === 'grass') {
    f.type = 'bandpass'; f.frequency.value = 1800 + Math.random() * 700; f.Q.value = 0.6;
    env(ac, g, t, 0.018, 0.22 * volume, 0.14);
  } else if (surf === 'sand') {
    f.type = 'highpass'; f.frequency.value = 2200 + Math.random() * 600;
    env(ac, g, t, 0.015, 0.24 * volume, 0.16);
  } else if (surf === 'dirt') {
    f.type = 'lowpass'; f.frequency.value = 580 + Math.random() * 240; f.Q.value = 0.7;
    env(ac, g, t, 0.01, 0.30 * volume, 0.12);
  } else if (surf === 'slab') {
    f.type = 'bandpass'; f.frequency.value = 1150 + Math.random() * 450; f.Q.value = 1.4;
    env(ac, g, t, 0.003, 0.26 * volume, 0.08);
  } else if (surf === 'wood') {
    f.type = 'bandpass'; f.frequency.value = 420 + Math.random() * 140; f.Q.value = 2.0;
    env(ac, g, t, 0.003, 0.30 * volume, 0.09);
  } else {
    // asphalt
    f.type = 'bandpass'; f.frequency.value = 950 + Math.random() * 480; f.Q.value = 0.9;
    env(ac, g, t, 0.004, 0.24 * volume, 0.085);
  }
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random());
  s.stop(t + 0.19);
});

defineVoice('coins', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = ac.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 2400 + Math.random() * 1400;
    const g = ac.createGain();
    env(ac, g, t + i * 0.07, 0.003, 0.12 * volume, 0.22);
    o.connect(g).connect(out);
    o.start(t + i * 0.07);
    o.stop(t + i * 0.07 + 0.3);
  }
});

defineVoice('deny', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const o = ac.createOscillator();
  o.type = 'square';
  o.frequency.value = 140;
  const g = ac.createGain();
  env(ac, g, t, 0.01, 0.07 * volume, 0.25);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.3);
});

/** Two-tone text message beep, the way every phone on the bus sounded. */
defineVoice('sms', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  [[1760, 0], [1760, 0.13], [2349, 0.26]].forEach(([f, dt]) => {
    const o = ac.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const g = ac.createGain();
    env(ac, g, t + dt, 0.004, 0.05 * volume, 0.08);
    o.connect(g).connect(out);
    o.start(t + dt);
    o.stop(t + dt + 0.12);
  });
});

/** Pneumatic door: a hiss that sweeps down, then a thunk. */
defineVoice('door', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const f = ac.createBiquadFilter();
  f.type = 'bandpass'; f.Q.value = 1.2;
  f.frequency.setValueAtTime(3200, t);
  f.frequency.exponentialRampToValueAtTime(700, t + 0.8);
  const g = ac.createGain();
  env(ac, g, t, 0.04, 0.35 * volume, 0.8);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random()); s.stop(t + 1.0);
  const o = ac.createOscillator();
  o.frequency.setValueAtTime(120, t + 0.75);
  o.frequency.exponentialRampToValueAtTime(50, t + 0.9);
  const g2 = ac.createGain();
  env(ac, g2, t + 0.75, 0.005, 0.35 * volume, 0.15);
  o.connect(g2).connect(out);
  o.start(t + 0.75); o.stop(t + 1.0);
});

/** Car horn: two detuned squares through a boxy band-pass. */
defineVoice('horn', (ac, out, { volume = 1, rate = 1, dur = 0.35 }) => {
  const t = ac.currentTime;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.8;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22 * volume, t + 0.02);
  g.gain.setValueAtTime(0.22 * volume, t + dur);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  for (const fr of [415 * rate, 495 * rate]) {
    const o = ac.createOscillator();
    o.type = 'square'; o.frequency.value = fr;
    o.connect(f); o.start(t); o.stop(t + dur + 0.1);
  }
  f.connect(g).connect(out);
});

defineVoice('thud', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const o = ac.createOscillator();
  o.frequency.setValueAtTime(90, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
  const g = ac.createGain();
  env(ac, g, t, 0.003, 0.5 * volume, 0.22);
  o.connect(g).connect(out); o.start(t); o.stop(t + 0.3);
  const s = noiseSrc(ac);
  const nf = ac.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 600;
  const g2 = ac.createGain(); env(ac, g2, t, 0.002, 0.3 * volume, 0.12);
  s.connect(nf).connect(g2).connect(out); s.start(t, Math.random()); s.stop(t + 0.2);
});

defineVoice('click', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2000;
  const g = ac.createGain(); env(ac, g, t, 0.001, 0.25 * volume, 0.03);
  s.connect(f).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.06);
});

/* ---------------- City 2.0 rich voices ---------------- */

/** Heavy tinny Lada door slam. */
defineVoice('carDoor', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const o = ac.createOscillator(); o.type = 'triangle';
  o.frequency.setValueAtTime(118, t); o.frequency.exponentialRampToValueAtTime(36, t + 0.14);
  const g = ac.createGain(); env(ac, g, t, 0.004, 0.55 * volume, 0.18);
  o.connect(g).connect(out); o.start(t); o.stop(t + 0.2);
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 1.4;
  const g2 = ac.createGain(); env(ac, g2, t, 0.002, 0.32 * volume, 0.09);
  s.connect(bp).connect(g2).connect(out); s.start(t, Math.random()); s.stop(t + 0.14);
});

/** VAZ-2107 starter crank (chug-chug-chug-vroom!). */
defineVoice('ignition', (ac, out, { volume = 1, stubborn = false }) => {
  const t = ac.currentTime;
  const pulses = stubborn ? 6 : 3;
  for (let i = 0; i < pulses; i++) {
    const t0 = t + i * 0.14;
    const o = ac.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(72 + i * 5, t0);
    o.frequency.linearRampToValueAtTime(52, t0 + 0.11);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340;
    const g = ac.createGain(); env(ac, g, t0, 0.015, 0.24 * volume, 0.11);
    o.connect(lp).connect(g).connect(out);
    o.start(t0); o.stop(t0 + 0.13);
  }
  // Engine catch burst
  const tc = t + pulses * 0.14;
  const o2 = ac.createOscillator(); o2.type = 'sawtooth';
  o2.frequency.setValueAtTime(110, tc); o2.frequency.exponentialRampToValueAtTime(58, tc + 0.38);
  const lp2 = ac.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 480;
  const g2 = ac.createGain(); env(ac, g2, tc, 0.02, 0.3 * volume, 0.36);
  o2.connect(lp2).connect(g2).connect(out); o2.start(tc); o2.stop(tc + 0.42);
});

/** Gearbox clunk on shifting gears. */
defineVoice('gearShift', (ac, out, { volume = 0.8 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 540; bp.Q.value = 2.4;
  const g = ac.createGain(); env(ac, g, t, 0.002, 0.28 * volume, 0.07);
  s.connect(bp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.1);
});

/** Turn signal relay tick-tock. */
defineVoice('blinker', (ac, out, { volume = 0.6, hi = true }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = hi ? 2400 : 1750; bp.Q.value = 3.5;
  const g = ac.createGain(); env(ac, g, t, 0.001, 0.16 * volume, 0.02);
  s.connect(bp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.035);
});

/** Short tyre screech / handbrake chirp. */
defineVoice('skid', (ac, out, { volume = 0.7, dur = 0.32 }) => {
  const t = ac.currentTime;
  const o = ac.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(1020 + Math.random() * 140, t);
  o.frequency.linearRampToValueAtTime(840, t + dur);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1450; bp.Q.value = 4.5;
  const g = ac.createGain(); env(ac, g, t, 0.025, 0.12 * volume, dur);
  o.connect(bp).connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
});

/** Trolleybus overhead wire high-voltage arc crackle! */
defineVoice('trolleySpark', (ac, out, { volume = 0.9 }) => {
  const t = ac.currentTime;
  for (let i = 0; i < 3; i++) {
    const dt = i * 0.032 + Math.random() * 0.015;
    const s = noiseSrc(ac);
    const hp = ac.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 4800 + Math.random() * 2200; hp.Q.value = 2.0;
    const g = ac.createGain(); env(ac, g, t + dt, 0.001, 0.32 * volume, 0.045);
    s.connect(hp).connect(g).connect(out); s.start(t + dt, Math.random()); s.stop(t + dt + 0.07);
  }
});

/** Bus / truck air-brake release pssshh. */
defineVoice('airBrake', (ac, out, { volume = 0.8 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2800;
  const g = ac.createGain(); env(ac, g, t, 0.015, 0.24 * volume, 0.42);
  s.connect(hp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.5);
});

/** Soviet Cyfral / Vizit podyezd intercom keypad melody + buzz. */
defineVoice('intercomBeep', (ac, out, { volume = 0.9 }) => {
  const t = ac.currentTime;
  [1200, 1500, 1800].forEach((f, i) => {
    const o = ac.createOscillator(); o.type = 'square'; o.frequency.value = f;
    const g = ac.createGain(); env(ac, g, t + i * 0.09, 0.003, 0.055 * volume, 0.06);
    o.connect(g).connect(out); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.08);
  });
  // Error buzz
  const bz = ac.createOscillator(); bz.type = 'sawtooth'; bz.frequency.value = 185;
  const bg = ac.createGain(); env(ac, bg, t + 0.34, 0.01, 0.065 * volume, 0.32);
  bz.connect(bg).connect(out); bz.start(t + 0.34); bz.stop(t + 0.7);
});

/** Hollow metallic stadium goalpost clang («ШТАНГА!»). */
defineVoice('postClang', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  [248, 412, 685, 1140].forEach((f, i) => {
    const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const g = ac.createGain(); env(ac, g, t, 0.002, (0.24 / (i + 1)) * volume, 0.55 - i * 0.08);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.65);
  });
});

/** Stadium goal celebration: crowd roar + classic organ fanfare + referee whistle! */
defineVoice('goalCheer', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  // Distant echoing crowd swell
  const s = noiseSrc(ac, true);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 780; bp.Q.value = 0.7;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.28 * volume, t + 0.25);
  g.gain.setValueAtTime(0.26 * volume, t + 1.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
  s.connect(bp).connect(g).connect(out); s.start(t); s.stop(t + 2.9);

  // Brass/organ stadium triad fanfare: C5 - E5 - G5 - C6!
  [[523.25, 0.08, 0.16], [659.25, 0.24, 0.16], [783.99, 0.40, 0.16], [1046.5, 0.58, 0.75]].forEach(([f, dt, dur]) => {
    const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    const og = ac.createGain(); env(ac, og, t + dt, 0.015, 0.085 * volume, dur);
    o.connect(lp).connect(og).connect(out); o.start(t + dt); o.stop(t + dt + dur + 0.08);
  });
});

/** Wooden domino slammed hard onto a courtyard table («РЫБА!»). */
defineVoice('dominoSlam', (ac, out, { volume = 1 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1350; bp.Q.value = 2.6;
  const g = ac.createGain(); env(ac, g, t, 0.001, 0.45 * volume, 0.055);
  s.connect(bp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.09);
  const o = ac.createOscillator(); o.type = 'triangle';
  o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(95, t + 0.06);
  const g2 = ac.createGain(); env(ac, g2, t, 0.002, 0.34 * volume, 0.07);
  o.connect(g2).connect(out); o.start(t); o.stop(t + 0.09);
});

/** Bandpass telephone formant speech blips for payphone calls. */
defineVoice('phoneVoice', (ac, out, { volume = 0.85, pitch = 1 }) => {
  const t = ac.currentTime;
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1250; bp.Q.value = 1.6;
  bp.connect(out);
  const syls = 5 + Math.floor(Math.random() * 4);
  for (let i = 0; i < syls; i++) {
    const dt = i * 0.145 + (i > 2 ? 0.08 : 0);
    const o = ac.createOscillator(); o.type = 'sawtooth';
    const f0 = (165 + Math.random() * 65) * pitch;
    o.frequency.setValueAtTime(f0, t + dt);
    o.frequency.linearRampToValueAtTime(f0 * (0.85 + Math.random() * 0.32), t + dt + 0.1);
    const fm = ac.createBiquadFilter(); fm.type = 'bandpass'; fm.frequency.value = 700 + Math.random() * 900; fm.Q.value = 3.5;
    const g = ac.createGain(); env(ac, g, t + dt, 0.015, 0.14 * volume, 0.095);
    o.connect(fm).connect(g).connect(bp);
    o.start(t + dt); o.stop(t + dt + 0.13);
  }
});

/** FM radio static burst when changing stations. */
defineVoice('tuneStatic', (ac, out, { volume = 0.7 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass';
  bp.frequency.setValueAtTime(1400, t); bp.frequency.exponentialRampToValueAtTime(4200, t + 0.18); bp.Q.value = 0.8;
  const g = ac.createGain(); env(ac, g, t, 0.015, 0.22 * volume, 0.22);
  s.connect(bp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.28);
});

/** Train steel brake squeal when pulling into Aktobe-1 platform. */
defineVoice('brakeSqueal', (ac, out, { volume = 0.7 }) => {
  const t = ac.currentTime;
  for (const f of [2680, 3420]) {
    const o = ac.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 0.96, t + 1.3);
    const g = ac.createGain(); env(ac, g, t, 0.18, 0.038 * volume, 1.2);
    o.connect(g).connect(out); o.start(t); o.stop(t + 1.45);
  }
});

/** Soft distant evening Adhan harmonic phrase from Nurdaulet minaret. */
defineVoice('adhan', (ac, out, { volume = 0.7 }) => {
  const t = ac.currentTime;
  // Gentle Hijaz-inspired modal vocal synth phrase through minaret bandpass
  const notes = [
    [293.66, 0.0, 1.05], [311.13, 1.05, 0.55], [369.99, 1.6, 1.15],
    [392.00, 2.75, 0.75], [369.99, 3.5, 0.65], [311.13, 4.15, 0.55], [293.66, 4.7, 1.45],
  ];
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 920; bp.Q.value = 1.4;
  bp.connect(out);
  for (const [f, dt, dur] of notes) {
    const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const vib = ac.createOscillator(); vib.frequency.value = 5.2;
    const vg = ac.createGain(); vg.gain.value = 3.2;
    vib.connect(vg).connect(o.frequency);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t + dt);
    g.gain.exponentialRampToValueAtTime(0.055 * volume, t + dt + 0.14);
    g.gain.setValueAtTime(0.05 * volume, t + dt + dur - 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dt + dur);
    o.connect(g).connect(bp);
    o.start(t + dt); vib.start(t + dt);
    o.stop(t + dt + dur + 0.06); vib.stop(t + dt + dur + 0.06);
  }
});

/** Flag snapping briskly in the evening steppe wind. */
defineVoice('flagSnap', (ac, out, { volume = 0.6 }) => {
  const t = ac.currentTime;
  const s = noiseSrc(ac);
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 460; bp.Q.value = 1.1;
  const g = ac.createGain(); env(ac, g, t, 0.008, 0.2 * volume, 0.14);
  s.connect(bp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.18);
});

/* ---------------- built-in loops ---------------- */

/**
 * Combustion engine + subtle tyre road hiss, with live Doppler support.
 */
defineLoop('engine', (ac, out, { kind = 'petrol' }) => {
  const base = kind === 'petrol' ? 28 : kind === 'diesel' ? 20 : 16;
  const o1 = ac.createOscillator(); o1.type = 'sawtooth';
  const o2 = ac.createOscillator(); o2.type = 'square';
  const n = noiseSrc(ac, true);
  const nf = ac.createBiquadFilter(); nf.type = 'bandpass'; nf.Q.value = 0.7;
  const ng = ac.createGain(); ng.gain.value = kind === 'petrol' ? 0.14 : 0.22;
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2.4;
  const mix = ac.createGain(); mix.gain.value = 0.0001;
  const g1 = ac.createGain(); g1.gain.value = 0.5;
  const g2 = ac.createGain(); g2.gain.value = 0.25;
  o1.connect(g1).connect(lp);
  o2.connect(g2).connect(lp);
  n.connect(nf).connect(ng).connect(lp);
  lp.connect(mix).connect(out);
  o1.start(); o2.start(); n.start();
  const set = ({ rate = 1, load = 0.3, volume = 1, doppler = 1 }) => {
    const t = ac.currentTime;
    const f = base * rate * doppler;
    o1.frequency.setTargetAtTime(f, t, 0.05);
    o2.frequency.setTargetAtTime(f * 0.5 * 1.01, t, 0.05);
    nf.frequency.setTargetAtTime(f * 4.2, t, 0.05);
    lp.frequency.setTargetAtTime(180 + f * (3 + load * 6), t, 0.06);
    mix.gain.setTargetAtTime(Math.max(0.0001, volume * 0.18), t, 0.08);
  };
  return {
    set,
    stop() {
      const t = ac.currentTime;
      mix.gain.setTargetAtTime(0.0001, t, 0.1);
      setTimeout(() => { o1.stop(); o2.stop(); n.stop(); }, 500);
    },
  };
});

/** Trolleybus traction motor whine & converter hum, with Doppler shift. */
defineLoop('electric', (ac, out) => {
  const whine = ac.createOscillator(); whine.type = 'sine';
  const hum = ac.createOscillator(); hum.type = 'triangle'; hum.frequency.value = 100;
  const gw = ac.createGain(); gw.gain.value = 0.0001;
  const gh = ac.createGain(); gh.gain.value = 0.0001;
  whine.connect(gw).connect(out);
  hum.connect(gh).connect(out);
  whine.start(); hum.start();
  return {
    set({ rate = 1, load = 0.3, volume = 1, doppler = 1 }) {
      const t = ac.currentTime;
      whine.frequency.setTargetAtTime((180 + rate * 260) * doppler, t, 0.08);
      hum.frequency.setTargetAtTime(100 * doppler, t, 0.08);
      gw.gain.setTargetAtTime(Math.max(0.0001, volume * 0.036 * (0.3 + load)), t, 0.1);
      gh.gain.setTargetAtTime(Math.max(0.0001, volume * 0.042), t, 0.1);
    },
    stop() {
      const t = ac.currentTime;
      gw.gain.setTargetAtTime(0.0001, t, 0.1);
      gh.gain.setTargetAtTime(0.0001, t, 0.1);
      setTimeout(() => { whine.stop(); hum.stop(); }, 500);
    },
  };
});

/** Filtered noise bed, for wind, tyres on asphalt, bazaar murmur and town hum. */
defineLoop('noise', (ac, out, { freq = 400, q = 0.5, type = 'lowpass' }) => {
  const n = noiseSrc(ac, true);
  const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ac.createGain(); g.gain.value = 0.0001;
  n.connect(f).connect(g).connect(out);
  n.start(0, Math.random() * 1.5);
  return {
    set({ volume = 1, freq: fr }) {
      const t = ac.currentTime;
      g.gain.setTargetAtTime(Math.max(0.0001, volume), t, 0.2);
      if (fr) f.frequency.setTargetAtTime(fr, t, 0.2);
    },
    stop() { g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.2); setTimeout(() => n.stop(), 800); },
  };
});

/* ---------------- engine ---------------- */

const REF_DIST = 6;
const DEFAULT_MAX_DIST = 145;

export function createAudio({ volume = 0.5 } = {}) {
  let ac = null, master = null, exterior = null, interiorFilter = null;
  let sfx = null, amb = null, cabin = null, musicGain = null, reverbSend = null, reverbGain = null;
  let muted = false;
  let vol = volume;
  let interiorOn = false;
  let targetReverb = 0.16;
  const loops = new Set();
  const listener = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 1, rz: 0, init: false };
  let birdsT = 2, swiftT = 7, cricketT = 0.8;
  let ambience = null;

  function spatial(pos, volumeIn, maxDist = DEFAULT_MAX_DIST) {
    if (!pos) return { gain: volumeIn, pan: 0, lpf: 18000, dist: 0 };
    const dx = pos.x - listener.x, dy = (pos.y ?? 0) - listener.y, dz = pos.z - listener.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > maxDist) return { gain: 0, pan: 0, lpf: 1200, dist: d };
    const fall = d < REF_DIST ? 1 : REF_DIST / (REF_DIST + (d - REF_DIST) * 1.05);
    const edge = 1 - Math.max(0, (d - maxDist * 0.7) / (maxDist * 0.3));
    const pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * listener.rx + dz * listener.rz) / d)) : 0;
    // Natural air absorption: highs gently soften with distance
    const lpf = Math.max(1200, 18000 * Math.exp(-d / 65));
    return { gain: volumeIn * fall * edge, pan: pan * 0.84, lpf, dist: d };
  }

  function chain(pos, volumeIn, { maxDist = DEFAULT_MAX_DIST, cabin: isCabin = false, reverb = 0.35 } = {}) {
    const g = ac.createGain();
    const p = ac.createStereoPanner();
    const lpf = ac.createBiquadFilter();
    lpf.type = 'lowpass';
    const s = isCabin ? { gain: volumeIn, pan: 0, lpf: 18000 } : spatial(pos, volumeIn, maxDist);
    g.gain.value = s.gain;
    p.pan.value = s.pan;
    lpf.frequency.value = s.lpf;
    g.connect(lpf).connect(p);
    if (isCabin) {
      p.connect(cabin);
    } else {
      p.connect(sfx);
      if (reverbSend && reverb > 0.01) {
        const rg = ac.createGain();
        rg.gain.value = reverb;
        p.connect(rg).connect(reverbSend);
      }
    }
    return { g, p, lpf };
  }

  function startAmbience() {
    const windL = LOOPS.noise(ac, amb, { freq: 360, q: 0.35 });
    const windR = LOOPS.noise(ac, amb, { freq: 410, q: 0.35 });
    const hum = LOOPS.noise(ac, amb, { freq: 115, q: 0.7 });
    windL.set({ volume: 0.04 });
    windR.set({ volume: 0.035 });
    hum.set({ volume: 0.055 });
    ambience = { windL, windR, hum, t: 0 };
  }

  function sparrow() {
    const t = ac.currentTime;
    const n = 2 + Math.floor(Math.random() * 4);
    const g = ac.createGain();
    const p = ac.createStereoPanner();
    p.pan.value = Math.random() * 1.6 - 0.8;
    g.gain.value = 0.018 + Math.random() * 0.025;
    g.connect(p).connect(amb);
    for (let i = 0; i < n; i++) {
      const o = ac.createOscillator(); o.type = 'sine';
      const t0 = t + i * (0.09 + Math.random() * 0.05);
      const f0 = 3800 + Math.random() * 1400;
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.exponentialRampToValueAtTime(f0 * (0.7 + Math.random() * 0.2), t0 + 0.06);
      const e = ac.createGain(); env(ac, e, t0, 0.005, 1, 0.06);
      o.connect(e).connect(g); o.start(t0); o.stop(t0 + 0.1);
    }
  }

  /** High screaming June swifts wheeling over Aktobe rooftops (inspired by film/score.js). */
  function swift() {
    const t = ac.currentTime;
    const g = ac.createGain();
    const p = ac.createStereoPanner();
    p.pan.value = Math.random() * 1.6 - 0.8;
    g.gain.value = 0.014;
    g.connect(p).connect(amb);
    const o = ac.createOscillator(); o.type = 'sine';
    const f0 = 5100 + Math.random() * 650;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.82, t + 0.34);
    const e = ac.createGain(); env(ac, e, t, 0.03, 1, 0.32);
    o.connect(e).connect(g); o.start(t); o.stop(t + 0.38);
  }

  /** Warm Kazakh June steppe crickets / cicadas at dusk & night. */
  function cricket(night) {
    const t = ac.currentTime;
    const g = ac.createGain();
    const p = ac.createStereoPanner();
    p.pan.value = Math.random() * 1.8 - 0.9;
    g.gain.value = (0.012 + night * 0.022);
    g.connect(p).connect(amb);
    const f = 4350 + Math.random() * 480;
    for (let i = 0; i < 4; i++) {
      const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const e = ac.createGain(); env(ac, e, t + i * 0.055, 0.006, 1, 0.038);
      o.connect(e).connect(g); o.start(t + i * 0.055); o.stop(t + i * 0.055 + 0.048);
    }
  }

  const api = {
    get ready() { return !!ac; },
    get context() { return ac; },
    get cabinBus() { return cabin; },
    get ambBus() { return amb; },
    get muted() { return muted; },
    get volume() { return vol; },
    start() {
      if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      ac = new Ctx();
      sharedNoise(ac);
      master = ac.createGain();
      master.gain.value = muted ? 0 : vol;
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      master.connect(comp).connect(ac.destination);

      // Exterior bus passes through cabin muffle filter when sitting inside a car or bus
      exterior = ac.createGain();
      interiorFilter = ac.createBiquadFilter();
      interiorFilter.type = 'lowpass';
      interiorFilter.frequency.value = interiorOn ? 1150 : 20000;
      exterior.connect(interiorFilter).connect(master);

      sfx = ac.createGain(); sfx.connect(exterior);
      amb = ac.createGain(); amb.connect(exterior);

      // Stereo algorithmic reverb send on exterior bus
      const conv = ac.createConvolver();
      conv.buffer = buildReverbIR(ac, 1.6);
      reverbSend = ac.createGain();
      reverbGain = ac.createGain();
      reverbGain.gain.value = targetReverb;
      reverbSend.connect(conv).connect(reverbGain).connect(exterior);

      // Unmuffled cabin bus for VAZ-2107 car radio, blinker, ignition, UI
      cabin = ac.createGain(); cabin.connect(master);
      musicGain = ac.createGain(); musicGain.gain.value = 0.5; musicGain.connect(master);

      startAmbience();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) ac.suspend(); else ac.resume();
      });
    },
    setVolume(v) {
      vol = v;
      if (master && !muted) master.gain.setTargetAtTime(v, ac.currentTime, 0.05);
    },
    setInterior(on) {
      interiorOn = !!on;
      if (ac && interiorFilter) {
        interiorFilter.frequency.setTargetAtTime(interiorOn ? 1150 : 20000, ac.currentTime, 0.14);
      }
    },
    setAcousticEnv({ reverb = 0.16 } = {}) {
      targetReverb = reverb;
      if (ac && reverbGain) reverbGain.gain.setTargetAtTime(targetReverb, ac.currentTime, 0.35);
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : vol, ac.currentTime, 0.05);
      return muted;
    },
    play(name, opts = {}) {
      if (!ac || !VOICES[name]) return;
      const { g } = chain(opts.pos, opts.volume ?? 1, opts);
      if (g.gain.value <= 0.0005) return;
      VOICES[name](ac, g, { ...opts, volume: 1 });
    },
    loop(name, opts = {}) {
      const handle = {
        name, opts: { ...opts }, voice: null, g: null, p: null, lpf: null,
        prevPos: opts.pos ? { x: opts.pos.x, y: opts.pos.y ?? 0, z: opts.pos.z } : null,
        stopped: false,
        set(params) { Object.assign(this.opts, params); if (this.voice) this.voice.set({ ...this.opts, volume: 1 }); },
        stop() { this.stopped = true; this.voice?.stop(); loops.delete(this); },
      };
      loops.add(handle);
      return handle;
    },
    update(dt, camera, night = 0) {
      const safeDt = Math.max(dt, 1 / 120);
      if (camera) {
        const nx = camera.position.x, ny = camera.position.y, nz = camera.position.z;
        if (listener.init) {
          listener.vx = Math.max(-50, Math.min(50, (nx - listener.x) / safeDt));
          listener.vy = Math.max(-50, Math.min(50, (ny - listener.y) / safeDt));
          listener.vz = Math.max(-50, Math.min(50, (nz - listener.z) / safeDt));
        }
        listener.x = nx; listener.y = ny; listener.z = nz; listener.init = true;
        const yaw = camera.rotation.y;
        listener.rx = Math.cos(yaw);
        listener.rz = -Math.sin(yaw);
      }
      if (!ac) return;
      for (const h of loops) {
        if (h.stopped) continue;
        const s = h.opts.cabin
          ? { gain: h.opts.volume ?? 1, pan: 0, lpf: 18000, dist: 0 }
          : spatial(h.opts.pos, h.opts.volume ?? 1, h.opts.maxDist ?? DEFAULT_MAX_DIST);

        // Compute real radial Doppler ratio for moving sound sources
        let doppler = 1;
        if (h.opts.pos && !h.opts.cabin) {
          const px = h.opts.pos.x, py = h.opts.pos.y ?? 0, pz = h.opts.pos.z;
          if (h.prevPos && s.dist > 1.0) {
            const svx = Math.max(-90, Math.min(90, (px - h.prevPos.x) / safeDt));
            const svy = Math.max(-90, Math.min(90, (py - h.prevPos.y) / safeDt));
            const svz = Math.max(-90, Math.min(90, (pz - h.prevPos.z) / safeDt));
            const ux = (px - listener.x) / s.dist;
            const uy = (py - listener.y) / s.dist;
            const uz = (pz - listener.z) / s.dist;
            const vRad = (svx - listener.vx) * ux + (svy - listener.vy) * uy + (svz - listener.vz) * uz;
            doppler = Math.max(0.76, Math.min(1.32, 343 / (343 + vRad)));
          }
          h.prevPos = { x: px, y: py, z: pz };
        }

        if (!h.voice && s.gain > 0.001) {
          const c = chain(h.opts.pos, h.opts.volume ?? 1, h.opts);
          h.g = c.g; h.p = c.p; h.lpf = c.lpf;
          h.voice = LOOPS[h.name](ac, h.g, h.opts);
          h.voice.set({ ...h.opts, volume: 1, doppler });
        }
        if (h.voice) {
          h.g.gain.setTargetAtTime(s.gain, ac.currentTime, 0.08);
          h.p.pan.setTargetAtTime(s.pan, ac.currentTime, 0.08);
          h.lpf.frequency.setTargetAtTime(s.lpf, ac.currentTime, 0.1);
          if (Math.abs(doppler - (h.lastDoppler ?? 1)) > 0.015) {
            h.lastDoppler = doppler;
            h.voice.set({ ...h.opts, volume: 1, doppler });
          }
          if (s.gain <= 0.0005 && h.opts.pos) {
            h.voice.stop();
            h.voice = null;
            h.g = null;
          }
        }
      }
      if (ambience) {
        ambience.t += dt;
        const gust = 0.042 + 0.028 * Math.sin(ambience.t * 0.21) * Math.sin(ambience.t * 0.53 + 1);
        ambience.windL.set({ volume: gust, freq: 290 + gust * 2800 });
        ambience.windR.set({ volume: gust * 0.85, freq: 340 + gust * 2400 });
        ambience.hum.set({ volume: 0.055 * (1 - night * 0.42) });
      }
      // Sparrows & swifts in evening; cicadas & crickets take over at dusk/night!
      if (night < 0.65) {
        birdsT -= dt;
        if (birdsT <= 0) { sparrow(); birdsT = 1.8 + Math.random() * 5.2; }
        swiftT -= dt;
        if (swiftT <= 0) { swift(); swiftT = 6 + Math.random() * 11; }
      }
      if (night > 0.25) {
        cricketT -= dt;
        if (cricketT <= 0) { cricket(night); cricketT = 0.55 + Math.random() * 1.4; }
      }
    },
  };
  return api;
}

/* ------------------------------------------------------------------ *
 * Procedural 2007 Aktobe Car Radio & Cassette Deck (100% WebAudio).
 *
 * Played through a warm car-speaker bandpass EQ on `audio.cabinBus`
 * inside the player's VAZ-2107 (press B to switch stations) and faintly
 * inside marshrutkas. Zero external audio files!
 *
 * Stations:
 *   0  OFF (just the valves ticking and wooden seat beads creaking)
 *   1  101.4 Европа Плюс Актобе — 2000s Eurodance / RU-pop synth arps
 *   2  103.8 Шансон / Русское — acoustic guitar + bayan accordion
 *   3  105.0 Қазақ Радиосы — 2-string Kazakh dombra + dauylpaz drum
 *   4  Кассета (Сторона А) — Kino-inspired post-punk bass & guitar
 *   5  MP3-диск с базара (10 в 1!) — upbeat Kazakh toi synth-pop
 * ------------------------------------------------------------------ */

export const STATIONS = [
  { id: 'off',     name: 'Радио выкл.',               note: 'Just the valves ticking and wooden seat beads creaking.' },
  { id: 'europa',  name: '101.4 FM · Европа Плюс',    note: 'Eurodance synth-pop. Somebody requests a song for Lena from 11 мкр.' },
  { id: 'shanson', name: '103.8 FM · Шансон',         note: 'Acoustic guitar, bayan chords, and a gravel voice about a long road.' },
  { id: 'qazaq',   name: '105.0 FM · Қазақ Радиосы',  note: 'Dombra kui & dauylpaz rhythm drifting through the steppe static.' },
  { id: 'kino',    name: 'Кассета · Кино (Сторона А)', note: 'Slightly chewed at the start — driving bassline and chorus guitar.' },
  { id: 'bazaar',  name: 'MP3 с базара · 10 в 1!',    note: '200 hits on one disc. Kazakh toi synth-pop at 132 BPM.' },
];

const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

export function createRadio(game) {
  let stationIdx = 0;
  let active = false;
  let gainNode = null, eqNode = null;
  let timer = 0, step = 0;

  function ensureBus() {
    const ac = game.audio.context;
    if (!ac || !game.audio.cabinBus) return null;
    if (!gainNode) {
      eqNode = ac.createBiquadFilter();
      eqNode.type = 'bandpass';
      eqNode.frequency.value = 1150;
      eqNode.Q.value = 0.55;
      gainNode = ac.createGain();
      gainNode.gain.value = 0.22;
      eqNode.connect(gainNode).connect(game.audio.cabinBus);
    }
    return { ac, out: eqNode };
  }

  function note(ac, out, freq, dur, { type = 'triangle', vol = 0.14, attack = 0.008, cutoff = 2800 } = {}) {
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  function drum(ac, out, kind = 'kick', vol = 0.24) {
    const t = ac.currentTime;
    if (kind === 'kick') {
      const o = ac.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(135, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      const g = ac.createGain();
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.18);
    } else if (kind === 'dauylpaz') {
      const o = ac.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(112, t); o.frequency.exponentialRampToValueAtTime(64, t + 0.18);
      const g = ac.createGain();
      g.gain.setValueAtTime(vol * 0.85, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.28);
    } else {
      // Snare / hat
      const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.09), ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const s = ac.createBufferSource(); s.buffer = buf;
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = kind === 'hat' ? 5200 : 1400;
      const g = ac.createGain();
      g.gain.setValueAtTime(vol * (kind === 'hat' ? 0.35 : 0.65), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'hat' ? 0.04 : 0.09));
      s.connect(hp).connect(g).connect(out); s.start(t); s.stop(t + 0.095);
    }
  }

  /** Kazakh 2-string dombra modal pluck (D3 open drone + D4/G4 melody string). */
  function dombra(ac, out, melodyMidi, vol = 0.18) {
    // Open lower string (D3 = 50) + upper string melody
    for (const [m, v] of [[50, vol * 0.52], [melodyMidi, vol]]) {
      const f = midi(m);
      note(ac, out, f, 0.26, { type: 'triangle', vol: v, attack: 0.003, cutoff: 2600 });
      note(ac, out, f * 2.003, 0.14, { type: 'sawtooth', vol: v * 0.22, attack: 0.002, cutoff: 3400 });
    }
  }

  function tickStation(st, s) {
    const bus = ensureBus();
    if (!bus) return;
    const { ac, out } = bus;

    if (st.id === 'europa') {
      // 124 BPM Eurodance / RU-pop (Am - F - C - G)
      const roots = [45, 45, 45, 45, 41, 41, 41, 41, 48, 48, 48, 48, 43, 43, 43, 43];
      const lead = [69, 0, 72, 71, 69, 0, 64, 0, 65, 0, 69, 67, 64, 0, 67, 0];
      const b = roots[s % 16];
      if (s % 2 === 0) drum(ac, out, 'kick', 0.24);
      if (s % 2 === 1) drum(ac, out, 'hat', 0.14);
      if (s % 4 === 2) drum(ac, out, 'snare', 0.15);
      note(ac, out, midi(b + (s % 2 ? 12 : 0)), 0.19, { type: 'sawtooth', vol: 0.12, cutoff: 950 });
      const l = lead[s % 16];
      if (l) note(ac, out, midi(l), 0.22, { type: 'square', vol: 0.09, cutoff: 2400 });
    } else if (st.id === 'shanson') {
      // 96 BPM acoustic-guitar + bayan waltz/march (Am - Dm - E7 - Am)
      const prog = [[57, 60, 64], [50, 57, 62], [52, 56, 59], [57, 60, 64]];
      const bar = Math.floor(s / 4) % 4;
      const chord = prog[bar];
      if (s % 4 === 0) {
        note(ac, out, midi(chord[0] - 12), 0.34, { type: 'triangle', vol: 0.18, cutoff: 700 });
        drum(ac, out, 'kick', 0.16);
      } else if (s % 2 === 1) {
        for (const m of chord) note(ac, out, midi(m), 0.22, { type: 'sawtooth', vol: 0.055, cutoff: 1700 });
      }
      if (s % 4 === 2) drum(ac, out, 'snare', 0.10);
    } else if (st.id === 'qazaq') {
      // Galloping 2-string Kazakh dombra kui (D minor / pentatonic gallops)
      const mel = [62, 65, 67, 69, 67, 65, 62, 64, 65, 69, 72, 69, 67, 65, 64, 62];
      dombra(ac, out, mel[s % 16], s % 4 === 0 ? 0.19 : 0.13);
      if (s % 4 === 0 || s % 4 === 3) drum(ac, out, 'dauylpaz', 0.18);
    } else if (st.id === 'kino') {
      // Iconic post-punk steady bass & chorused guitar (Am - Em - Dm - E)
      const bass = [45, 45, 45, 45, 40, 40, 40, 40, 38, 38, 38, 38, 40, 40, 43, 40];
      const riff = [69, 0, 64, 67, 64, 0, 59, 0, 62, 0, 65, 64, 62, 0, 59, 0];
      const wow = 1 + Math.sin(s * 0.23) * 0.004; // warm cassette wow/flutter
      if (s % 4 === 0 || s % 4 === 2) drum(ac, out, 'kick', 0.22);
      if (s % 4 === 1 || s % 4 === 3) drum(ac, out, 'snare', 0.16);
      note(ac, out, midi(bass[s % 16]) * wow, 0.22, { type: 'sawtooth', vol: 0.14, cutoff: 820 });
      const r = riff[s % 16];
      if (r) note(ac, out, midi(r) * wow, 0.26, { type: 'triangle', vol: 0.11, cutoff: 2200 });
    } else if (st.id === 'bazaar') {
      // Upbeat Kazakh toi / wedding synth-pop (132 BPM)
      const mel = [69, 71, 72, 74, 72, 71, 69, 67, 69, 72, 76, 74, 72, 71, 69, 64];
      if (s % 2 === 0) drum(ac, out, 'kick', 0.24);
      if (s % 2 === 1) drum(ac, out, 'hat', 0.16);
      if (s % 4 === 2) drum(ac, out, 'snare', 0.16);
      note(ac, out, midi(45 + ((s >> 2) % 2 ? 5 : 0)), 0.16, { type: 'sawtooth', vol: 0.12, cutoff: 1050 });
      note(ac, out, midi(mel[s % 16]), 0.16, { type: 'square', vol: 0.09, cutoff: 3000 });
    }
  }

  const STEP_SEC = { europa: 0.24, shanson: 0.31, qazaq: 0.18, kino: 0.25, bazaar: 0.22 };

  return {
    get station() { return STATIONS[stationIdx]; },
    setActive(on, { volume = 0.22 } = {}) {
      active = !!on;
      if (gainNode && game.audio.context) {
        gainNode.gain.setTargetAtTime(active ? volume : 0.0001, game.audio.context.currentTime, 0.12);
      }
    },
    setStation(idx) {
      stationIdx = ((idx % STATIONS.length) + STATIONS.length) % STATIONS.length;
      step = 0; timer = 0;
      game.audio.play('tuneStatic', { cabin: true, volume: 0.65 });
      return STATIONS[stationIdx];
    },
    next() {
      const st = this.setStation(stationIdx + 1);
      game.hud.flash(`${st.name} · ${st.note}`, 2900);
      if (st.id !== 'off') game.checklist?.mark('radio');
      return st;
    },
    update(dt) {
      if (!active || stationIdx === 0 || !game.audio.ready) return;
      const st = STATIONS[stationIdx];
      timer -= dt;
      if (timer <= 0) {
        tickStation(st, step++);
        timer = STEP_SEC[st.id] || 0.25;
      }
    },
  };
}

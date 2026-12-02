import { BLOCKS } from '../world/plan.js';

/* ------------------------------------------------------------------ *
 * District Soundscapes System (City 2.0).
 *
 * Continuously adapts Aktobe's acoustic space & ambient audio to where
 * you are standing:
 *   - Central Bazaar: warm crowd chatter bed + faint cart/crate clanks
 *   - Microdistricts: concrete courtyard slapback reverb + echoing
 *     distant carpet-beating & domino clacks
 *   - Nurdaulet Mosque: gentle echoing evening Adhan harmonic motif
 *     drifting down from the 57 m minaret at dusk
 *   - Central Square: brisk flag snaps in the evening wind
 *   - Central Stadium: open-bowl stadium reverb
 * ------------------------------------------------------------------ */

function inBlock(x, z, b, pad = 6) {
  return x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad;
}

export function createSoundscape(game) {
  let bazaarBed = null;
  let zone = 'avenue';
  let eventT = 4;
  let adhanT = 22;

  function detectZone(x, z) {
    if (inBlock(x, z, BLOCKS.bazaar)) return 'bazaar';
    if (inBlock(x, z, BLOCKS.mikro) || inBlock(x, z, BLOCKS.nineStorey)) return 'courtyard';
    if (inBlock(x, z, BLOCKS.stadium)) return 'stadium';
    if (inBlock(x, z, BLOCKS.square)) return 'square';
    if (inBlock(x, z, BLOCKS.westEdge)) return 'mosque';
    if (inBlock(x, z, BLOCKS.station)) return 'station';
    return 'avenue';
  }

  return {
    get zone() { return zone; },
    update(dt) {
      if (!game.audio.ready) return;
      const cam = game.camera.position;
      const next = detectZone(cam.x, cam.z);

      if (next !== zone) {
        zone = next;
        const reverb = zone === 'stadium' ? 0.44
          : zone === 'courtyard' ? 0.34
          : zone === 'bazaar' ? 0.24
          : zone === 'mosque' ? 0.32
          : 0.14;
        game.audio.setAcousticEnv({ reverb });
      }

      // Bazaar stereo murmur bed (only alive near the bazaar)
      const night = game.tod?.night ?? 0;
      if (!bazaarBed) {
        bazaarBed = game.audio.loop('noise', {
          pos: { x: 46, y: 2, z: -48 }, maxDist: 95,
          freq: 780, q: 1.4, type: 'bandpass', volume: 0.001,
        });
      }
      // Bazaar buzzes busily in the evening and quiets down at night
      bazaarBed.set({ volume: Math.max(0.0005, (1 - night * 0.85) * 0.095) });

      // Contextual zone one-shots
      eventT -= dt;
      if (eventT <= 0) {
        eventT = 5.5 + Math.random() * 8.5;
        if (zone === 'square') {
          game.audio.play('flagSnap', {
            pos: { x: -86 + (Math.random() - 0.5) * 30, y: 9, z: 16 }, volume: 0.55,
          });
        } else if (zone === 'courtyard' && night < 0.55) {
          // Distant courtyard carpet beating or domino clack
          const offX = (Math.random() - 0.5) * 36;
          const offZ = (Math.random() - 0.5) * 36;
          const v = Math.random() < 0.55 ? 'dominoSlam' : 'thwack';
          game.audio.play(v, { pos: { x: cam.x + offX, y: 1.2, z: cam.z + offZ }, volume: 0.45, reverb: 0.7 });
        } else if (zone === 'bazaar' && night < 0.7) {
          game.audio.play('coins', {
            pos: { x: 42 + (Math.random() - 0.5) * 28, y: 1.4, z: -44 + (Math.random() - 0.5) * 28 },
            volume: 0.32,
          });
        }
      }

      // Gentle evening Adhan motif drifting from Nurdaulet minaret (x=-168, y=45, z=-93)
      adhanT -= dt;
      if (adhanT <= 0) {
        adhanT = 55 + Math.random() * 45;
        const dist = Math.hypot(cam.x - (-168), cam.z - (-93));
        if (dist < 260) {
          game.audio.play('adhan', {
            pos: { x: -168, y: 42, z: -93 },
            maxDist: 320,
            volume: 0.85,
            reverb: 0.85,
          });
        }
      }
    },
  };
}

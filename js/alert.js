// "Säg till när det är dags att gå av" (F-039): a chime, a vibration where the browser
// allows it, and a spoken line in Swedish from the phone's own text-to-speech. Browsers
// only let a page make sound after a tap, so unlock() is called from one (Starta resan,
// the alert switch, Prova larmet). The screen is kept on while the alert is on (Screen
// Wake Lock), since a page cannot follow the GPS with the screen off.

let audio = null;

/** Call from a tap: lets the page play sound later. */
export function unlock() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !audio) audio = new AC();
    if (audio?.state === 'suspended') audio.resume();
  } catch { audio = null; }
  try { window.speechSynthesis?.getVoices(); } catch { /* none */ }
}

/** Three short rising beeps. Returns true if it could play. */
export function chime() {
  if (!audio) return false;
  try {
    const t0 = audio.currentTime + 0.05;
    [660, 880, 1100].forEach((f, i) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.22);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + i * 0.22 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.22 + 0.2);
      o.connect(g).connect(audio.destination);
      o.start(t0 + i * 0.22);
      o.stop(t0 + i * 0.22 + 0.21);
    });
    return true;
  } catch {
    return false;
  }
}

/** Vibration: true when the browser accepted it (it may still be off in the phone's settings). */
export function vibrate() {
  try {
    return typeof navigator.vibrate === 'function' && navigator.vibrate([300, 150, 300]) === true;
  } catch {
    return false;
  }
}

/** A Swedish voice, if the phone has one. */
export function swedishVoice() {
  try {
    return (window.speechSynthesis?.getVoices() || []).find((v) => /^sv(-|_|$)/i.test(v.lang)) || null;
  } catch {
    return null;
  }
}

/** Speaks a line in Swedish. Returns false when the browser has no speech. */
export function speak(text) {
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return false;
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = 'sv-SE';
    const v = swedishVoice();
    if (v) u.voice = v;
    synth.cancel();
    synth.speak(u);
    return true;
  } catch {
    return false;
  }
}

/** The full alert. */
export function alertNow(text) {
  return { sound: chime(), vibration: vibrate(), speech: speak(text) };
}

// ---------- Keeping the screen on ----------
let lock = null;
let pending = null; // a request on its way
let wanted = false;

export async function keepScreenOn(on) {
  wanted = on;
  try {
    if (on && !lock && navigator.wakeLock) {
      if (!pending) {
        pending = navigator.wakeLock.request('screen').then((l) => {
          l.addEventListener('release', () => { if (lock === l) lock = null; });
          lock = l;
        }).finally(() => { pending = null; });
      }
      await pending;
    }
    // Turned off while the request was on its way, or now.
    if (!wanted && lock) {
      const l = lock;
      lock = null;
      await l.release();
    }
  } catch { if (!wanted) lock = null; }
  return !!lock;
}

export const screenLockSupported = () => !!navigator.wakeLock;

// The lock is dropped when the page is hidden; take it again when it comes back.
document.addEventListener('visibilitychange', () => {
  if (wanted && document.visibilityState === 'visible') keepScreenOn(true);
});

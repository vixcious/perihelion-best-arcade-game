// PERIHELION's sound: every effect is synthesized with WebAudio — no audio files, nothing to
// load. The context starts on the first user gesture (browser policy), a master gain keeps
// the mix polite, and M mutes. Shots are rate-limited so a held trigger stays a rattle,
// not a wall of oscillators.

export function createAudio() {
  let ctx = null;
  let master = null;
  let muted = false;
  let lastShotAt = 0;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    return true;
  }

  function tone({ type = 'square', from = 440, to = null, dur = 0.12, gain = 0.2, delay = 0 }) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    if (to !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise({ dur = 0.3, gain = 0.3, from = 1800, to = 120, delay = 0 }) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(to, 20), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(g).connect(master);
    src.start(t0);
  }

  /** Play the sounds a batch of world events calls for. */
  function ingest(events) {
    if (!ctx || muted) return;
    for (const e of events) {
      if (e.type === 'shoot') {
        const now = performance.now();
        if (now - lastShotAt < 70) continue;
        lastShotAt = now;
        tone({ type: 'square', from: 880, to: 320, dur: 0.09, gain: 0.10 });
      } else if (e.type === 'enemyShoot') {
        tone({ type: 'sawtooth', from: 300, to: 140, dur: 0.14, gain: 0.07 });
      } else if (e.type === 'hit') {
        tone({ type: 'triangle', from: 1500, to: 900, dur: 0.05, gain: 0.08 });
      } else if (e.type === 'kill') {
        noise({ dur: e.kind === 'dreadnought' ? 0.7 : 0.32, gain: 0.26, from: 2200, to: 90 });
        tone({ type: 'sine', from: 180, to: 40, dur: 0.3, gain: 0.22 });
        if (e.ring) tone({ type: 'triangle', from: 1320, to: 1980, dur: 0.16, gain: 0.12, delay: 0.03 });
      } else if (e.type === 'playerDown') {
        noise({ dur: 0.9, gain: 0.4, from: 2600, to: 50 });
        tone({ type: 'sawtooth', from: 320, to: 36, dur: 0.8, gain: 0.2 });
      } else if (e.type === 'shieldDown') {
        tone({ type: 'triangle', from: 2100, to: 700, dur: 0.22, gain: 0.16 });
        noise({ dur: 0.18, gain: 0.12, from: 4000, to: 800 });
      } else if (e.type === 'pickup') {
        tone({ type: 'triangle', from: 660, dur: 0.09, gain: 0.14 });
        tone({ type: 'triangle', from: 990, dur: 0.1, gain: 0.14, delay: 0.07 });
        tone({ type: 'triangle', from: 1320, dur: 0.14, gain: 0.12, delay: 0.14 });
      } else if (e.type === 'nova') {
        noise({ dur: 0.8, gain: 0.34, from: 500, to: 4000 });
        tone({ type: 'sine', from: 90, to: 420, dur: 0.6, gain: 0.2 });
      } else if (e.type === 'waveStart') {
        tone({ type: 'sawtooth', from: 196, dur: 0.22, gain: 0.12 });
        tone({ type: 'sawtooth', from: 294, dur: 0.26, gain: 0.12, delay: 0.12 });
      } else if (e.type === 'waveClear') {
        tone({ type: 'triangle', from: 523, dur: 0.12, gain: 0.13 });
        tone({ type: 'triangle', from: 659, dur: 0.12, gain: 0.13, delay: 0.1 });
        tone({ type: 'triangle', from: 784, dur: 0.2, gain: 0.13, delay: 0.2 });
      } else if (e.type === 'extraLife') {
        [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'square', from: f, dur: 0.11, gain: 0.09, delay: i * 0.08 }));
      } else if (e.type === 'gameOver') {
        tone({ type: 'sawtooth', from: 392, to: 98, dur: 1.1, gain: 0.16, delay: 0.25 });
      } else if (e.type === 'respawn') {
        tone({ type: 'sine', from: 440, to: 880, dur: 0.18, gain: 0.1 });
      }
    }
  }

  return {
    /** Call from a user gesture so the context may start. */
    unlock() {
      ensure();
    },
    ingest,
    toggleMute() {
      muted = !muted;
      return muted;
    },
    get muted() {
      return muted;
    },
  };
}

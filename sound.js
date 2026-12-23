/*
 * Sound effects, made on the spot with Web Audio, so there are no sound files to download.
 * MarblesSound.play(name, { at: seconds from now, ...options }); set MarblesSound.muted to silence it.
 */
(function (root) {
  'use strict';

  // ---------- building blocks: a short tone and a short burst of filtered noise ----------
  // Both start at time t, jump to `vol` and fade out over `len` seconds.
  function fade(ctx, out, t, vol, len, attack) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(out);
    return g;
  }
  function tone(ctx, out, t, { f, to, len, vol, type = 'sine', attack = 0.004 }) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
    o.connect(fade(ctx, out, t, vol, len, attack));
    o.start(t);
    o.stop(t + len + 0.02);
  }
  const noiseOf = new WeakMap(); // one second of noise per audio context
  function noise(ctx, out, t, { f, to, q = 1, len, vol, type = 'bandpass', attack = 0.003 }) {
    let buf = noiseOf.get(ctx);
    if (!buf) {
      buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      noiseOf.set(ctx, buf);
    }
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.Q.value = q;
    b.frequency.setValueAtTime(f, t);
    if (to) b.frequency.exponentialRampToValueAtTime(to, t + len);
    s.connect(b);
    b.connect(fade(ctx, out, t, vol, len, attack));
    s.start(t, Math.random() * 0.9);
    s.stop(t + len + 0.02);
  }
  const vary = (x, by) => x * (1 + (Math.random() * 2 - 1) * by);

  // ---------- the sounds ----------
  const SOUNDS = {
    // a glass marble tapping into a wooden hole
    hop(ctx, out, t) {
      tone(ctx, out, t, { f: vary(1050, 0.06), to: 620, len: 0.07, vol: 0.13 });
      noise(ctx, out, t, { f: 2600, q: 1.5, len: 0.025, vol: 0.12 });
    },
    // a hard knock, then the marble tumbling away home
    kill(ctx, out, t) {
      noise(ctx, out, t, { f: 1800, q: 0.7, len: 0.09, vol: 0.6 });
      tone(ctx, out, t, { f: 190, to: 60, len: 0.22, vol: 0.55, type: 'triangle' });
      tone(ctx, out, t + 0.05, { f: 720, to: 130, len: 0.34, vol: 0.24, type: 'triangle' });
    },
    // rising fanfare that ends on a held chord
    win(ctx, out, t, { quiet }) {
      const v = quiet ? 0.12 : 0.26;
      [523, 659, 784].forEach((f, i) => tone(ctx, out, t + i * 0.13, { f, len: 0.22, vol: v, type: 'triangle' }));
      [523, 659, 784, 1047].forEach((f) => tone(ctx, out, t + 0.4, { f, len: 1, vol: v * 0.75, type: 'triangle', attack: 0.01 }));
    },
    // two soft bell notes
    turn(ctx, out, t) {
      [[784, 0], [1175, 0.14]].forEach(([f, d]) => {
        tone(ctx, out, t + d, { f, len: 0.4, vol: 0.14 });
        tone(ctx, out, t + d, { f: f * 2, len: 0.2, vol: 0.03 });
      });
    },
    // the die: one tick per tumble, and a firmer knock when it lands
    tick(ctx, out, t) { noise(ctx, out, t, { f: vary(1900, 0.25), q: 3, len: 0.03, vol: 0.7 }); },
    land(ctx, out, t) {
      noise(ctx, out, t, { f: 1300, q: 1.5, len: 0.05, vol: 0.26 });
      tone(ctx, out, t, { f: 260, to: 150, len: 0.09, vol: 0.16, type: 'triangle' });
    },
    dice(ctx, out, t) {
      for (let i = 0; i < 6; i++) SOUNDS.tick(ctx, out, t + i * 0.055 + i * i * 0.004);
      SOUNDS.land(ctx, out, t + 0.46);
    },
    // one bell note, higher for each marble in: C, E, G, high C
    finish(ctx, out, t, { n = 1 }) {
      const f = [523, 659, 784, 1047][Math.min(4, Math.max(1, n)) - 1];
      tone(ctx, out, t, { f, len: 0.55, vol: 0.18 });
      tone(ctx, out, t, { f: f * 3, len: 0.18, vol: 0.03 });
    },
    // cards riffling together
    shuffle(ctx, out, t) {
      for (let i = 0; i < 14; i++) noise(ctx, out, t + i * 0.024, { f: vary(3400, 0.2), q: 1.2, len: 0.022, vol: 0.24 });
    },
    // n cards flicked off the deck, in step with the dealing animation
    deal(ctx, out, t, { n = 8 }) {
      for (let i = 0; i < n; i++) noise(ctx, out, t + i * 0.055, { f: vary(2500, 0.15), q: 1, len: 0.035, vol: 0.2 });
    },
    // air rushing past
    whoosh(ctx, out, t) {
      noise(ctx, out, t, { f: 350, to: 2200, q: 1.1, len: 0.38, vol: 0.6, attack: 0.16 });
    },
  };

  // ---------- playing ----------
  const AC = root.AudioContext || root.webkitAudioContext;
  let ctx = null, out = null;
  const api = {
    muted: false,
    SOUNDS,
    play(name, opts = {}) {
      // Until the first tap the browser keeps audio paused. Skip those sounds: queued ones would
      // all go off at once later.
      if (api.muted || !ctx || ctx.state !== 'running') return;
      try { SOUNDS[name](ctx, out, ctx.currentTime + 0.005 + (opts.at || 0), opts); } catch (e) { console.warn(e); }
    },
  };
  // Browsers only allow sound after a tap or key press, and phones pause it again in the background.
  function wake() {
    if (!AC) return;
    if (!ctx) {
      try { ctx = new AC(); } catch { return; }
      out = ctx.createDynamicsCompressor(); // only catches the peaks when loud sounds overlap
      out.threshold.value = -6;
      out.ratio.value = 4;
      out.connect(ctx.destination);
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }
  if (root.document) {
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(ev, wake, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (ctx && !document.hidden) wake(); });
  }
  root.MarblesSound = api;
})(window);

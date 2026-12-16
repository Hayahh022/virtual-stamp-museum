/* A soft music-box waltz, composed for this gallery and played by the browser itself (no audio files). */
(() => {
  const BEAT = .78;
  const hz = n => 440 * Math.pow(2, (n - 69) / 12);
  // [bass, three chord tones] per bar: Am F C G Dm Am E Am
  const BARS = [[45, 57, 60, 64], [41, 57, 60, 65], [48, 55, 60, 64], [43, 55, 59, 62], [50, 57, 62, 65], [45, 57, 60, 64], [40, 56, 59, 64], [45, 57, 60, 64]];
  const TUNE = [[76, 0, 72], [77, 0, 76], [79, 76, 72], [74, 0, 0], [77, 0, 74], [76, 72, 69], [71, 0, 68], [69, 0, 0]];
  let ctx, out, send, timer, next = 0, bar = 0, wanted = false;
  function setup(c) {
    out = c.createGain(); out.gain.value = 0; out.connect(c.destination);
    send = c.createGain(); send.gain.value = .34;
    const delay = c.createDelay(1), fb = c.createGain(), soft = c.createBiquadFilter();
    delay.delayTime.value = .39; fb.gain.value = .42; soft.type = 'lowpass'; soft.frequency.value = 2200;
    send.connect(delay); delay.connect(soft); soft.connect(fb); fb.connect(delay); soft.connect(out);
  }
  function note(c, n, t, len, vol, type, attack) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = hz(n);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(.0004, t + len);
    o.connect(g); g.connect(out); g.connect(send); o.start(t); o.stop(t + len + .05);
  }
  function playBar(c, i, t) {
    const [bass, ...ch] = BARS[i % 8], again = Math.floor(i / 8) % 2;
    note(c, bass, t, BEAT * 3.2, .22, 'triangle', .08);
    ch.forEach((n, k) => note(c, n, t + BEAT * k, BEAT * 2.2, .075, 'sine', .02));
    TUNE[i % 8].forEach((n, k) => {
      if (!n) return;
      const at = t + BEAT * k + (again ? .02 : 0);
      note(c, n, at, BEAT * 2.4, .11, 'sine', .006); note(c, n + 12, at, BEAT * .9, .03, 'sine', .004);
    });
  }
  function schedule() { while (next < ctx.currentTime + 1.2) { playBar(ctx, bar++, next); next += BEAT * 3; } }
  function on() {
    wanted = true;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    if (!ctx) { ctx = new AC(); setup(ctx); }
    ctx.resume(); next = Math.max(next, ctx.currentTime + .1);
    out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setTargetAtTime(.55, ctx.currentTime, .6);
    clearInterval(timer); schedule(); timer = setInterval(schedule, 250);
    return true;
  }
  function off() {
    wanted = false; if (!ctx) return;
    clearInterval(timer); out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setTargetAtTime(0, ctx.currentTime, .15);
    setTimeout(() => { if (!wanted) ctx.suspend(); }, 700);
  }
  document.addEventListener('visibilitychange', () => { if (!ctx || !wanted) return; if (document.hidden) { clearInterval(timer); ctx.suspend(); } else on(); });
  window.Music = { on, off };
})();

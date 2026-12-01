// ---------- RSW coming soon: RSW TV ----------
// One page where the themes keep coming. It opens on the teaser's own red ink: the RSW logo (the Core
// Block Monogram) brushed on in four broad passes and the seal stamped, while a clock ticks and the music rises. On the drop the set starts
// flipping channels, one every two bars, and each is a whole different world: manga, liquid chrome,
// volt, riso, stickers, a Swiss poster, thermal heat, and last the RSW logo itself. A burst of static comes
// between them, then it's back to the ink, round and round. A countdown to the launch (February 2027) ticks underneath. A
// movie-trailer score (music.js) scores it, landing every channel on a hit. With reduced motion there's no static or movement; the channels just change every 6 s.
(() => {
  const $ = (s) => document.querySelector(s);
  const CHANNELS = [
    { k: 'ink', tone: 'dark' },
    { k: 'manga', tone: 'light' },
    { k: 'chrome', tone: 'dark' },
    { k: 'volt', tone: 'dark' },
    { k: 'riso', tone: 'light' },
    { k: 'sticker', tone: 'light' },
    { k: 'swiss', tone: 'light' },
    { k: 'thermal', tone: 'dark' },
    { k: 'mask', tone: 'dark' }, // the logo's own channel ends each round
  ];
  const BEAT = 60 / 120; // the soundtrack's tempo, s
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const HOLD = reduce ? 6 : 8 * BEAT; // each channel runs two bars
  // The ink, timed with reel.css: the brush reaches the W, RSW is done (the seal); then the drop
  const INK = { build: 1.5, written: 2.55, wait: 2.6 };
  const STATIC = 0.16; // s of static just before each cut, so the new channel lands on the beat
  const sound = window.rswSound ?? { autoplay: async () => true, enable() {}, cue() {}, beats: () => [], brush() {} };
  const soundOn = () => $('.sound')?.getAttribute('aria-pressed') === 'true';

  const sections = [...document.querySelectorAll('.ch')];
  const staticEl = $('.static');
  const sctx = staticEl.getContext('2d');
  staticEl.width = 120;
  staticEl.height = 68;
  const noise = sctx.createImageData(120, 68);

  let t = 0; // the set's clock, s: it stops while the page is hidden
  let last = 0;
  let current = -1;
  let inkAt = 0;
  let built = false;
  let written = false;
  let writtenAt = 0;
  let firstCut = 0; // when channel 02 comes on; the rest follow every HOLD
  let next = 1; // the channel the next cut goes to (past the last one: back to the ink)
  let statik = false;
  let kick = 0;
  let heatAt = 0;

  function show(i) {
    for (const el of sections) el.classList.remove('is-on');
    void sections[i].offsetWidth; // so its entrance plays again
    sections[i].classList.add('is-on');
    document.body.dataset.tone = CHANNELS[i].tone;
    current = i;
    if (CHANNELS[i].k === 'chrome' && !reduce) {
      document.getElementById('melt')?.beginElement?.(); // the metal lands liquid
      document.getElementById('shine')?.beginElementAt?.(0.9); // then a glint runs across it
    }
    if (CHANNELS[i].k === 'thermal') heatAt = t;
  }

  function startInk(opening) {
    if (opening) sound.cue('open');
    sound.cue('paint', 'rsw');
    inkAt = t;
    built = written = false;
    firstCut = 0;
    next = 1;
    endStatic();
    show(0);
  }

  function cut(n) {
    endStatic();
    if (n >= CHANNELS.length) {
      sound.cue('leave', CHANNELS[current].k);
      startInk(false);
      return;
    }
    show(n);
    sound.cue('written', CHANNELS[n].k); // it lands on the score's hit for it
    next = n + 1;
  }

  function endStatic() {
    statik = false;
    staticEl.classList.remove('on');
    sound.brush(0);
  }

  function drawStatic() {
    const d = noise.data;
    const band = (t * 400) % 68; // a brighter band rolling down, like a TV losing the signal
    for (let y = 0, i = 0; y < 68; y++) {
      const lift = Math.abs(y - band) < 6 ? 70 : 0;
      for (let x = 0; x < 120; x++, i += 4) {
        const v = Math.min(255, ((Math.random() * 200) | 0) + lift);
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    sctx.putImageData(noise, 0, 0);
  }

  // ---------- Thermal: hot blobs drifting round a cooler middle, where the words are ----------
  const heat = $('.heat');
  const hctx = heat.getContext('2d');
  let HW = 160;
  let HH = 90;
  let himg = null;
  const PAL = (() => {
    const stops = [[0, [6, 2, 10]], [0.22, [44, 8, 84]], [0.42, [150, 20, 118]], [0.6, [232, 58, 52]], [0.76, [255, 140, 0]], [0.9, [255, 214, 50]], [1, [255, 250, 220]]];
    const out = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const v = i / 255;
      let s = 0;
      while (s < stops.length - 2 && v > stops[s + 1][0]) s++;
      const [a, ca] = stops[s];
      const [b, cb] = stops[s + 1];
      const f = (v - a) / (b - a);
      for (let c = 0; c < 3; c++) out[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * f;
    }
    return out;
  })();
  const BLOBS = [0, 1, 2, 3, 4, 5].map((i) => ({ ax: 0.32 + (i % 3) * 0.06, ay: 0.3 + ((i + 1) % 3) * 0.05, fx: 0.07 + i * 0.023, fy: 0.05 + i * 0.019, ph: i * 1.7, r: 0.16 + (i % 2) * 0.07 }));

  function sizeHeat() {
    HH = Math.max(40, Math.round((HW * innerHeight) / innerWidth));
    heat.width = HW;
    heat.height = HH;
    himg = hctx.createImageData(HW, HH);
  }

  function drawHeat() {
    const warm = reduce ? 1 : Math.min(1, (t - heatAt) / 0.9);
    const pump = 1 + kick * 0.22;
    const aspect = HW / HH;
    const pts = BLOBS.map((b) => [0.5 + b.ax * Math.sin(t * b.fx * 6.283 + b.ph), 0.5 + b.ay * Math.cos(t * b.fy * 6.283 + b.ph * 1.3), b.r * b.r]);
    const d = himg.data;
    for (let y = 0, i = 0; y < HH; y++) {
      const ny = y / HH;
      for (let x = 0; x < HW; x++, i += 4) {
        const nx = x / HW;
        let sum = 0;
        for (const [px, py, r2] of pts) {
          const dx = (nx - px) * aspect;
          const dy = ny - py;
          sum += r2 / (dx * dx + dy * dy + r2 * 0.18);
        }
        const cx = (nx - 0.5) * aspect;
        const cy = ny - 0.5;
        const cool = 1.1 * Math.exp(-(cx * cx) / 0.16 - (cy * cy) / 0.035); // keep it darker behind the words
        const v = Math.max(0, (1 - Math.exp(-sum * 0.5)) * pump - cool) * warm;
        const p = Math.min(255, (v * 255) | 0) * 3;
        d[i] = PAL[p];
        d[i + 1] = PAL[p + 1];
        d[i + 2] = PAL[p + 2];
        d[i + 3] = 255;
      }
    }
    hctx.putImageData(himg, 0, 0);
  }

  // ---------- The clock ----------
  function frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    t += dt;

    for (const kind of sound.beats()) {
      if (kind === 'kick') kick = 1;
      // The drop: the channels start flipping a bar later, on the downbeat
      if (kind === 'drop' && written && !firstCut) firstCut = t + 4 * BEAT;
      // The score's hit for the next channel: it comes on now, and the timing after it is set from here,
      // so a slow frame can't leave the pictures behind the music
      if (kind === 'cut' && firstCut && !reduce) {
        firstCut = t - (next - 1) * HOLD;
        cut(next);
      }
    }
    kick *= Math.exp(-dt * 9);
    document.documentElement.style.setProperty('--kick', kick.toFixed(3));

    if (current === 0) {
      const s = t - inkAt;
      if (!built && s >= INK.build) {
        built = true;
        sound.cue('build'); // the brush reaches the W: the music rises
      }
      if (!written && s >= INK.written) {
        written = true;
        writtenAt = t;
        sound.cue('written', 'rsw'); // RSW is done: the drop
      }
      // Sound off, or no drop heard: a bar after the seal
      if (written && !firstCut && t - writtenAt >= (soundOn() ? INK.wait : 0)) firstCut = writtenAt + 0.6 + 4 * BEAT;
      if (reduce && firstCut) firstCut = inkAt + HOLD;
    }

    if (firstCut) {
      const due = firstCut + (next - 1) * HOLD;
      if (!statik && !reduce && t >= due - STATIC) {
        statik = true;
        staticEl.classList.add('on');
        sound.brush(1); // the hiss of the channel changing
      }
      if (t >= due + (soundOn() && !reduce ? 0.3 : 0)) cut(next); // with sound on, only if the score's hit is late
    }
    if (statik) drawStatic();
    if (CHANNELS[current]?.k === 'thermal') drawHeat();
    requestAnimationFrame(frame);
  }

  function go() {
    last = performance.now();
    startInk(true);
    requestAnimationFrame(frame);
  }

  // ---------- The countdown: to the launch, 1 February 2027, midnight in Ahmedabad ----------
  const LAUNCH = Date.parse('2027-02-01T00:00:00+05:30');
  const units = Object.fromEntries([...document.querySelectorAll('.count [data-u]')].map((el) => [el.dataset.u, el]));
  const two = (n) => String(n).padStart(2, '0');
  function tick() {
    const s = Math.max(0, Math.floor((LAUNCH - Date.now()) / 1000));
    units.d.textContent = two(Math.floor(s / 86400));
    units.h.textContent = two(Math.floor(s / 3600) % 24);
    units.m.textContent = two(Math.floor(s / 60) % 60);
    units.s.textContent = two(s % 60);
    if (!s) {
      $('.count').classList.add('done');
      $('.count-when').textContent = 'Out now';
    }
  }
  tick();
  setInterval(tick, 250); // a quarter second, so the seconds turn over on time

  addEventListener('resize', sizeHeat);
  $('.replay').addEventListener('click', () => startInk(true));

  // Fonts first, so no channel swaps typefaces mid-entrance
  (document.fonts?.ready ?? Promise.resolve()).then(() => {
    sizeHeat();
    sound.autoplay().then((allowed) => {
      if (allowed) {
        sound.enable();
        go();
        return;
      }
      // Most browsers keep a page silent until a tap: the tap starts the channels and the music together
      const gate = $('.gate');
      gate.hidden = false;
      gate.focus();
      gate.addEventListener('click', () => {
        gate.hidden = true;
        sound.enable();
        go();
      }, { once: true });
    });
  });
})();

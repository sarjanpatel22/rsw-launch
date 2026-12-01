// ---------- RSW coming soon: the soundtrack ----------
// A movie-trailer score, made in the browser: nothing is downloaded or licensed, every sound is
// synthesised. 120 BPM in D minor. While the logo is painted a clock ticks over a low drone (the
// countdown to the launch); as the brush reaches the W the clock ticks twice as fast, taiko roll in and
// a riser climbs; and the drop lands on a braam, a huge growling blast of brass and synth. Then the hero
// theme over Dm Bb F C: strings running 16ths, low strings, taiko, booms and a hybrid slam, horns playing
// the theme. Its second half lifts: trumpets on the theme, a choir, the strings doubled an octave up.
// Every chord change is a channel change, so each channel lands on a hit or a braam, and the last one
// (the logo's own) gets a power-up charge into the boom that starts the next round.
// reel.js cues it (the clock while RSW is painted, the riser as the brush reaches the W, the drop when
// RSW lands) and moves the picture with its booms. Sound is on from the start; the Sound button mutes it.
window.rswSound = (() => {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const BPM = 120;
  const STEP = 60 / BPM / 4; // a 16th note, s
  const BAR = 16 * STEP;
  const LEVEL = 0.72; // the master volume
  // The drop's length in bars, timed with reel.js: the logo's bar, then eight channels of two bars each.
  // With reduced motion the channels keep their own time, so the theme just goes round.
  const ROUND = matchMedia('(prefers-reduced-motion: reduce)').matches ? Infinity : 17;
  const mtof = (note) => 440 * 2 ** ((note - 69) / 12); // a MIDI note number in Hz

  // The chords, two bars each, Dm Bb F C (i VI III VII): the root for the low strings and the braams,
  // the triad for the strings, and the choir's voicing
  const CHORDS = [
    { root: 38, triad: [50, 53, 57], choir: [50, 57, 62, 65] }, // Dm
    { root: 34, triad: [46, 50, 53], choir: [46, 53, 58, 62] }, // Bb
    { root: 41, triad: [53, 57, 60], choir: [53, 57, 60, 65] }, // F
    { root: 36, triad: [48, 52, 55], choir: [48, 55, 60, 64] }, // C
  ];
  // The hero theme, eight bars as [16th, length in 16ths, note]: on each chord a call that leaps up,
  // then an answer stepping back down
  const THEME = [];
  for (const [at, length, note] of [
    [0, 4, 62], [4, 12, 69], [16, 2, 70], [18, 2, 69], [20, 4, 67], [24, 8, 69],
    [32, 4, 62], [36, 12, 70], [48, 2, 72], [50, 2, 70], [52, 4, 69], [56, 8, 65],
    [64, 4, 65], [68, 12, 72], [80, 2, 74], [82, 2, 72], [84, 4, 69], [88, 8, 72],
    [96, 4, 67], [100, 12, 76], [112, 2, 77], [114, 2, 76], [116, 4, 74], [120, 8, 76],
  ]) THEME[at] = { note, length: length * STEP };
  // The strings' 16ths on a chord, and where they dig in: 3 + 3 + 2, with the taiko
  const ostinato = ([root, third, fifth], s) => [root, root, fifth, root, third, root, fifth, third + 12][s % 8];
  const ACCENT = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  const TAIKO = { 0: 0.55, 3: 0.3, 6: 0.35, 11: 0.3, 12: 0.42, 14: 0.36, 15: 0.24 };

  // ---------- The engine ----------
  // Works on a live AudioContext or an OfflineAudioContext (the test renders one)
  function engine(ctx, destination) {
    const now = () => ctx.currentTime;
    // The beat's big moments with their audio times, so the picture can move with them
    const pulses = [];
    const beat = (kind, at) => pulses.push({ kind, at }) > 256 && pulses.shift(); // nobody listening: keep it small

    // ---------- Building blocks ----------
    const gain = (value) => {
      const node = ctx.createGain();
      node.gain.value = value;
      return node;
    };
    const filter = (type, frequency, q = 0.7) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = q;
      return node;
    };
    // For a filter that sweeps or a pitch that wobbles: worked out once per 128 samples, not every
    // sample, which costs far less and sounds the same
    const coarse = (param) => {
      param.automationRate = 'k-rate';
      return param;
    };
    const pan = (node, side) => {
      if (!ctx.createStereoPanner) return node; // an older iPhone: no left and right, but nothing breaks
      const panner = ctx.createStereoPanner();
      panner.pan.value = side;
      return node.connect(panner);
    };
    function osc(type, frequency, t, end, detune = 0) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = frequency;
      o.detune.value = detune;
      o.start(t);
      o.stop(end);
      return o;
    }
    // A gain that rises to `peak` in `a` s, falls toward `s`×peak (time constant `d`), and lets go after `len`
    function vca(t, { a = 0.004, peak = 1, d = 0.2, s = 0, len = 0, r = 0.06 }) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + a);
      g.gain.setTargetAtTime(peak * s, t + a, d);
      if (len) g.gain.setTargetAtTime(0, t + Math.max(len, a), r);
      return g;
    }
    const curves = new Map();
    function shaper(drive) {
      if (!curves.has(drive)) {
        const curve = new Float32Array(1024);
        for (let i = 0; i < 1024; i++) curve[i] = Math.tanh(drive * (i / 511.5 - 1)) / Math.tanh(drive);
        curves.set(drive, curve);
      }
      const node = ctx.createWaveShaper();
      node.curve = curves.get(drive);
      return node;
    }
    function compressor(threshold, knee, ratio, attack, release) {
      const node = ctx.createDynamicsCompressor();
      node.threshold.value = threshold;
      node.knee.value = knee;
      node.ratio.value = ratio;
      node.attack.value = attack;
      node.release.value = release;
      return node;
    }

    // Mix: the instruments and the drums → muffle (a low-pass the teaser sweeps) → master → glue (a
    // compressor) → a limiter, so the braams can't clip → out
    const master = gain(0);
    master.connect(compressor(-14, 8, 4, 0.004, 0.2)).connect(compressor(-1.5, 0, 20, 0.001, 0.06)).connect(destination);
    const muffle = filter('lowpass', 18000, 0.8);
    muffle.connect(filter('highpass', 35)).connect(master); // below 35 Hz little hears it, but the compressor would
    const bus = gain(1);
    bus.connect(muffle);
    const drums = gain(1);
    drums.connect(muffle);

    const noise = ctx.createBuffer(2, ctx.sampleRate * 2, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = noise.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    // A hall: a convolver with a decaying-noise impulse, different in each ear; instruments send into it
    const hall = ctx.createConvolver();
    hall.buffer = (() => {
      const length = Math.floor(ctx.sampleRate * 2.6);
      const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
      }
      return buffer;
    })();
    hall.connect(gain(0.4)).connect(muffle);
    const send = (node, amount) => node.connect(gain(amount)).connect(hall);

    // A burst of filtered noise: a fast attack and an exponential fade
    function hiss(t, type, frequency, level, decay, out = drums, q = 0.7, side = 0) {
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const g = vca(t, { a: 0.001, peak: level, d: decay });
      source.connect(filter(type, frequency, q)).connect(g);
      (side ? pan(g, side) : g).connect(out);
      source.start(t, Math.random() * 1.5);
      source.stop(t + decay * 6 + 0.02);
      return g;
    }

    // Noise swept up through a band-pass, swelling toward the drop
    function riser(t, length, level) {
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const band = filter('bandpass', 300, 1.4);
      coarse(band.frequency).setValueAtTime(300, t);
      band.frequency.exponentialRampToValueAtTime(6000, t + length);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + length);
      source.connect(band).connect(g).connect(bus);
      source.start(t);
      source.stop(t + length + 0.3);
      return { source, g };
    }

    // ---------- Drums ----------
    // The clock: a click through a narrow band-pass, tick high and tock low
    const tick = (t, high, level) => hiss(t, 'bandpass', high ? 3600 : 2600, level, 0.012, drums, 6, high ? 0.4 : -0.4);

    // The boom: a sine falling from 160 Hz into the sub, a saturated copy so phones hear it too, a click
    function boom(t, level = 1, low = 40) {
      const o = osc('sine', 160, t, t + 1.2);
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(low + 10, t + 0.08);
      o.frequency.exponentialRampToValueAtTime(low, t + 0.6);
      const g = vca(t, { a: 0.002, peak: 0.45 * level, d: 0.15 });
      o.connect(g).connect(drums);
      g.connect(shaper(4)).connect(filter('lowpass', 500)).connect(gain(0.5)).connect(drums);
      hiss(t, 'highpass', 3000, 0.08 * level, 0.008);
    }

    // The slam: a hybrid trailer snare, a drum's body, its wires and a big room
    function slam(t, level = 0.7) {
      const o = osc('triangle', 185, t, t + 0.3);
      o.frequency.setValueAtTime(185, t);
      o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
      const body = vca(t, { a: 0.001, peak: 0.6 * level, d: 0.06 });
      o.connect(body).connect(drums);
      send(body, 0.4);
      send(hiss(t, 'bandpass', 2200, level, 0.09, drums, 0.5), 0.6);
      hiss(t, 'highpass', 6000, 0.2 * level, 0.05);
    }

    // Taiko: a big drum's boom and the stick on its skin, in the hall
    const dojo = gain(1);
    dojo.connect(drums);
    send(dojo, 0.33);
    function taiko(t, level = 0.5, f = 62) {
      const o = osc('sine', f * 2, t, t + 1);
      o.frequency.setValueAtTime(f * 2, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      o.connect(vca(t, { a: 0.002, peak: 0.6 * level, d: 0.22 })).connect(dojo);
      hiss(t, 'bandpass', 700, 0.8 * level, 0.05, dojo, 1);
    }

    const crash = (t, level) => send(hiss(t, 'highpass', 5000, level, 0.9, drums, 0.5, -0.3), 0.3);

    // A sub drop: the low tail of an impact
    function subDrop(t, level = 0.3) {
      const o = osc('sine', 90, t, t + 1.6);
      o.frequency.setValueAtTime(90, t);
      o.frequency.exponentialRampToValueAtTime(28, t + 1.3);
      o.connect(vca(t, { a: 0.003, peak: level, d: 0.45 })).connect(drums);
    }

    // ---------- The orchestra ----------
    // The braam: two saws each on the root, its fifth and octave, scooping up into the note, pushed
    // through a saturator and a filter that blasts open and settles, with a growl and a sub underneath
    function braam(t, root, len, size = 1) {
      const end = t + len + 1.5;
      const pre = gain(0.75);
      for (const note of [root, root + 7, root + 12]) {
        for (const cents of [-16, 15]) {
          const o = osc('sawtooth', mtof(note), t, end);
          o.detune.setValueAtTime(cents - 40, t);
          o.detune.linearRampToValueAtTime(cents, t + 0.12);
          o.connect(pre);
        }
      }
      const lp = filter('lowpass', 180, 1.2);
      coarse(lp.frequency).setValueAtTime(180, t);
      lp.frequency.exponentialRampToValueAtTime(2400, t + 0.22);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.22 + len * 0.6);
      const growl = gain(0.8);
      osc('sine', 27, t, end).connect(gain(0.2)).connect(growl.gain);
      const g = vca(t, { a: 0.03, peak: 0.11 * size, d: len * 0.5, s: 0.35, len, r: 0.5 });
      pre.connect(shaper(3)).connect(lp).connect(growl).connect(g).connect(bus);
      send(g, 0.5);
      const sub = vca(t, { a: 0.02, peak: 0.1 * size, d: len * 0.5, s: 0.4, len, r: 0.4 });
      osc('sine', mtof(root - 12), t, end).connect(sub).connect(bus);
      hiss(t, 'lowpass', 400, 0.25 * size, 0.5); // the thud under it
    }

    // A stab: the whole string section hitting the chord short and hard, with a big taiko
    function stab(t, chord) {
      const lp = filter('lowpass', 2400);
      for (const note of [chord.root, chord.root + 12, ...chord.triad]) osc('sawtooth', mtof(note), t, t + 0.9, (Math.random() - 0.5) * 16).connect(lp);
      const g = vca(t, { a: 0.004, peak: 0.085, d: 0.18 });
      lp.connect(g).connect(bus);
      send(g, 0.5);
      taiko(t, 0.6, 52);
      subDrop(t, 0.12);
    }

    // Spiccato strings: a saw bowed short, each note a few cents off, on the left or the right desk (the
    // desks share their filter, pan and hall send: the strings play 16ths, so it's the busiest part)
    const desks = [-0.35, 0.35].map((side) => {
      const desk = filter('lowpass', 4000);
      pan(desk, side).connect(bus);
      send(desk, 0.25);
      return desk;
    });
    function strings(t, note, level, side) {
      const g = vca(t, { a: 0.005, peak: 1.8 * level, d: 0.07 });
      osc('sawtooth', mtof(note), t, t + 0.45, (Math.random() - 0.5) * 12).connect(g).connect(desks[side < 0 ? 0 : 1]);
    }

    // Low strings: cellos and basses holding the chord's root under it all
    function lowStrings(t, root, len) {
      const lp = filter('lowpass', 700);
      for (const [note, cents] of [[root, -6], [root + 12, 6]]) osc('sawtooth', mtof(note), t, t + len + 1.2, cents).connect(lp);
      const g = vca(t, { a: 0.12, peak: 0.056, d: 0.6, s: 0.8, len, r: 0.3 });
      lp.connect(g).connect(bus);
      send(g, 0.3);
    }

    // Brass: two saws a voice (one for the octave doubling underneath) and a filter that opens on the
    // attack like a breath, vibrato on the long notes. Horns are warm; trumpets brighter. (The vibrato moves the frequency, not the detune, and
    // the filter stops moving after half a second: both would otherwise cost a lot every sample.)
    function brass(t, note, len, level, bright, sing = true) {
      const end = t + len + 0.7;
      const f = mtof(note);
      const lp = filter('lowpass', 350, 1.2);
      coarse(lp.frequency).setValueAtTime(350, t);
      lp.frequency.linearRampToValueAtTime(bright ? 4200 : 2800, t + 0.1);
      lp.frequency.linearRampToValueAtTime(bright ? 2600 : 1700, t + 0.5);
      let vibrato = null;
      if (sing && len > 0.6) {
        vibrato = ctx.createGain();
        vibrato.gain.setValueAtTime(0, t);
        vibrato.gain.linearRampToValueAtTime(f * 0.007, t + 0.6); // about 12 cents
        osc('sine', 5, t, end).connect(vibrato);
      }
      for (const cents of sing ? [-6, 6] : [3]) {
        const o = osc('sawtooth', f, t, end, cents);
        if (vibrato) vibrato.connect(coarse(o.frequency));
        o.connect(lp);
      }
      const g = vca(t, { a: bright ? 0.04 : 0.07, peak: 1.2 * level, d: 0.4, s: 0.85, len, r: 0.2 });
      lp.connect(g).connect(bus);
      send(g, 0.45);
    }

    // The choir: "ah" on the chord, two voices a part a little apart, saws through the vowel's formants
    const VOWEL = [[650, 3, 5], [1080, 1.8, 7], [2650, 0.9, 9]]; // Hz, level, Q
    function choir(t, notes, len, level = 0.045) {
      const end = t + len + 2;
      const voices = gain(0.6);
      for (const note of notes) {
        for (const cents of [-9, 9]) osc('sawtooth', mtof(note), t, end, cents + (Math.random() - 0.5) * 6).connect(voices);
      }
      const g = vca(t, { a: 0.3, peak: level, d: 0.8, s: 0.85, len, r: 0.6 });
      for (const [f, l, q] of VOWEL) voices.connect(filter('bandpass', f, q)).connect(gain(l)).connect(g);
      g.connect(bus);
      send(g, 0.6);
    }

    // The power-up: a tone climbing three octaves through a resonant filter, crackling faster and
    // faster, with the hiss of an aura
    function charge(t, len, level = 0.07) {
      const end = t + len;
      const lp = filter('lowpass', 300, 10);
      coarse(lp.frequency).setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(7000, end);
      for (const [note, type] of [[38, 'sawtooth'], [45, 'square']]) {
        const o = osc(type, mtof(note), t, end + 0.1);
        o.frequency.setValueAtTime(mtof(note), t);
        o.frequency.exponentialRampToValueAtTime(mtof(note + 36), end);
        o.connect(lp);
      }
      const crackle = gain(0.7);
      const lfo = osc('sine', 8, t, end + 0.1);
      lfo.frequency.setValueAtTime(8, t);
      lfo.frequency.exponentialRampToValueAtTime(30, end);
      lfo.connect(gain(0.3)).connect(crackle.gain);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, end - 0.03);
      g.gain.setTargetAtTime(0.0001, end - 0.03, 0.02);
      lp.connect(crackle).connect(g).connect(bus);
      send(g, 0.3);
      riser(t, len - 0.03, 0.12);
    }

    // A low drone, D and A, under the clock
    const drone = gain(0);
    const droneTone = filter('lowpass', 380);
    for (const [note, cents] of [[26, -7], [33, 6]]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = mtof(note);
      o.detune.value = cents;
      o.connect(droneTone);
      o.start();
    }
    droneTone.connect(drone).connect(bus);
    const droneTo = (level, t = now()) => drone.gain.setTargetAtTime(level, t, 0.6);

    // ---------- The score ----------
    let section = 'clock'; // clock: while RSW is painted; drop: from RSW landing to the round's end
    let pending = null; // a change waiting for the next beat
    let next = 0; // the time of the next unscheduled 16th
    let step = 0;
    let bar = 0; // bars since the drop
    let building = 0; // when the riser began, while it climbs to the drop
    let rising = null;

    // While RSW is painted: the clock ticks and tocks in 8ths. Once the brush reaches the W it ticks in
    // 16ths and the taiko roll in, swelling to the drop.
    function clock(t, s) {
      if (!building) {
        if (s % 2 === 0) tick(t, s % 4 === 0, 0.22);
        return;
      }
      const k = Math.min(1, Math.max(0, (t - building) / 1.2));
      tick(t, s % 2 === 0, 0.16 + 0.1 * k);
      if (s % 2 === 0 || k > 0.5) taiko(t, 0.15 + 0.4 * k, s % 2 ? 82 : 64);
    }

    // The drop's first bar: RSW lands on a braam and the choir, and the strings creep in
    function landing(t, s) {
      if (s === 0) {
        braam(t, CHORDS[0].root, 2 * BAR, 1.2);
        choir(t, CHORDS[0].choir, BAR);
        crash(t, 0.22);
        subDrop(t);
        boom(t);
        beat('kick', t);
      }
      if (s % 2 === 0) tick(t, s % 4 === 0, 0.07);
      if (s >= 4) strings(t, ostinato(CHORDS[0].triad, s), 0.01 + (s - 4) * 0.003, s % 2 ? 0.35 : -0.35);
      if (s >= 12) taiko(t, 0.22 + (s - 12) * 0.09, 78);
    }

    // The theme, a channel every two bars: eight bars, then eight more lifted, then round again
    function theme(t, b, s) {
      const lift = Math.floor((b - 1) / 8) % 2 === 1;
      const i = (b - 1) % 8; // the bar within the eight
      const chord = CHORDS[i >> 1];
      // Each chord change is a channel change: it lands on a stab or a braam
      if (s === 0 && i % 2 === 0) {
        beat('cut', t);
        crash(t, lift ? 0.17 : 0.13);
        lowStrings(t, chord.root, 2 * BAR - 0.1);
        if (lift || i === 4) braam(t, chord.root, 2 * BAR - 0.2, lift ? 1.1 : 1);
        else stab(t, chord);
        if (lift) choir(t, chord.choir, 2 * BAR - 0.3);
      }
      if (s % 2 === 0) tick(t, s % 4 === 0, 0.07); // the clock never stops
      if (b === ROUND - 1) {
        // The logo's channel ends the round: the power-up, booms on every beat, the drums rolling
        if (s === 0) charge(t, BAR);
        if (s % 4 === 0) {
          boom(t, 0.6 + s * 0.025);
          beat('kick', t);
        }
        if (s % 2 === 0 || s >= 8) taiko(t, s < 8 ? 0.3 : 0.2 + (s - 8) * 0.06, s % 2 ? 84 : 66);
        if (s >= 12) slam(t, 0.3 + (s - 12) * 0.12);
      } else {
        if (s === 0 || s === 10 || (lift && s === 7)) {
          boom(t, s ? 0.55 : 1);
          beat('kick', t);
        }
        if (s === 8) {
          slam(t);
          beat('clap', t);
        }
        if (TAIKO[s]) taiko(t, TAIKO[s] * (lift ? 1 : 0.85), s > 10 ? 80 : 62);
        if (lift && s % 2) taiko(t, 0.07, 130); // small drums in 16ths
        if (i === 7 && s >= 12) taiko(t, 0.3 + (s - 12) * 0.08, 96); // a fill into the next eight
      }
      const note = ostinato(chord.triad, s);
      strings(t, note, ACCENT[s] ? 0.055 : 0.038, s % 2 ? 0.35 : -0.35);
      if (lift) strings(t, note + 12, ACCENT[s] ? 0.035 : 0.025, s % 2 ? -0.35 : 0.35);
      const n = THEME[i * 16 + s];
      if (n) {
        brass(t, n.note, n.length, 0.06, false); // horns, doubled an octave down
        brass(t, n.note - 12, n.length, 0.055, false, false);
        if (lift) brass(t, n.note, n.length, 0.048, true); // trumpets
      }
    }

    // The round is over: a boom, and back to the clock while RSW is painted again
    function endRound(at) {
      section = 'clock';
      building = 0;
      boom(at, 1, 36);
      subDrop(at, 0.4);
      crash(at, 0.2);
      beat('kick', at);
      beat('cut', at);
      droneTo(0.07, at);
    }

    function play(t) {
      if (section === 'clock') clock(t, step);
      else if (bar === 0) landing(t, step);
      else theme(t, bar, step);
    }

    // Schedule every 16th that starts before `until`; a pending change lands on a beat
    function scheduleUntil(until) {
      while (next < until) {
        if (pending && step % 4 === 0) {
          pending(next);
          pending = null;
        }
        if (section === 'drop' && bar === ROUND && step === 0) endRound(next);
        play(next);
        next += STEP;
        step = (step + 1) % 16;
        if (step === 0) bar++;
      }
    }

    function begin(atTime, startSection) {
      next = atTime;
      step = 0;
      bar = 0;
      building = 0;
      pending = null;
      section = startSection === 'drop' ? 'drop' : 'clock';
      droneTo(section === 'clock' ? 0.07 : 0, atTime);
    }

    // The teaser's moments
    function cue(kind) {
      const t = Math.max(now(), next - STEP); // about now, on the grid
      if (kind === 'break') {
        // RSW is painted again: if the round hasn't ended yet (a replay), end it now
        pending = (at) => section === 'drop' && endRound(at);
      } else if (kind === 'build') {
        building = t;
        rising = riser(t, 1.8, 0.2);
      } else if (kind === 'drop') {
        pending = (at) => {
          section = 'drop';
          step = 0;
          bar = 0;
          building = 0;
          droneTo(0, at);
          beat('drop', at);
          if (rising) {
            rising.g.gain.cancelScheduledValues(at);
            rising.g.gain.setTargetAtTime(0.0001, at, 0.02);
            rising.source.stop(at + 0.3);
            rising = null;
          }
        };
      } else if (kind === 'muffle') {
        muffle.frequency.setTargetAtTime(650, now(), 0.25);
      } else if (kind === 'open') {
        muffle.frequency.setTargetAtTime(18000, now(), 0.35);
      }
    }

    // After the page was hidden: skip the missed 16ths instead of playing them all at once
    const resync = (t) => {
      if (next < t) next = t;
    };

    return {
      master, begin, scheduleUntil, cue, resync, pulses, noise,
      // Each sound on its own, for the test to measure
      parts: { tick, boom, slam, taiko, crash, subDrop, braam, stab, strings, lowStrings, brass, choir, charge, CHORDS },
    };
  }

  // ---------- Live: autoplay, the button, and the teaser's cues ----------
  // Sound is on from the start. Most browsers keep a page silent until its first tap, so reel.js
  // asks autoplay() first and, when the answer is no, opens with a "Tap to enter" screen whose tap
  // starts the teaser and the music together. The button mutes and unmutes.
  const button = document.querySelector('.sound');
  let ctx = null;
  let live = null;
  let timer = 0;
  let on = false;
  let swishGain = null;
  let swishFilter = null;
  // Where the teaser is, so sound switched on mid-way starts in the right section
  const where = { opening: true, key: 'rsw', phase: 'paint', rounds: 0 };

  function show() {
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = `Sound <b>${on ? 'on' : 'off'}</b>`;
  }

  // The audio graph, made once. Made before any tap, a context starts suspended in most browsers.
  function prepare() {
    if (ctx || !AudioContext) return;
    ctx = new AudioContext();
    live = engine(ctx, ctx.destination);
    // The brush swish: band-passed noise that follows the brush's speed
    const source = ctx.createBufferSource();
    source.buffer = live.noise;
    source.loop = true;
    swishFilter = ctx.createBiquadFilter();
    swishFilter.type = 'bandpass';
    swishFilter.frequency.value = 1400;
    swishFilter.Q.value = 0.7;
    swishGain = ctx.createGain();
    swishGain.gain.value = 0;
    source.connect(swishFilter).connect(swishGain).connect(live.master);
    source.start();
  }

  function enable() {
    prepare();
    if (!ctx) return;
    // iPhones mute web audio on the silent switch unless the page says it plays media
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx.resume?.();
    on = true;
    const t = ctx.currentTime + 0.05;
    const painting = where.opening || (where.key === 'rsw' && where.phase === 'paint');
    live.begin(t, painting ? 'clock' : 'drop');
    live.master.gain.cancelScheduledValues(t);
    live.master.gain.setTargetAtTime(LEVEL, t, 0.15);
    clearInterval(timer);
    timer = setInterval(() => live.scheduleUntil(ctx.currentTime + 0.15), 25);
    show();
  }

  function disable() {
    on = false;
    clearInterval(timer);
    timer = 0;
    live?.master.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    show();
  }

  button.addEventListener('click', () => (on ? disable() : enable()));
  show();

  // Quiet while the page is hidden (another app, a locked phone); back in time when it returns
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !on) return;
    if (document.hidden) {
      clearInterval(timer);
      ctx.suspend?.();
    } else {
      ctx.resume?.().then(() => {
        live.resync(ctx.currentTime + 0.05);
        clearInterval(timer);
        timer = setInterval(() => live.scheduleUntil(ctx.currentTime + 0.15), 25);
      });
    }
  });

  return {
    // Whether this browser lets the page play sound before any tap (most don't)
    autoplay() {
      prepare();
      return new Promise((resolve) => setTimeout(() => resolve(ctx?.state === 'running'), 60));
    },
    enable,
    // The beats heard since the last call (kick, clap, drop, and cut: a channel change), for reel.js to
    // move the picture with.
    // Allows for the speakers' delay; beats older than a moment are dropped (the page was hidden).
    beats() {
      if (!on || !live) return [];
      const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
      const due = [];
      while (live.pulses.length && live.pulses[0].at <= heard) {
        const pulse = live.pulses.shift();
        if (heard - pulse.at < 0.25) due.push(pulse.kind);
      }
      return due;
    },
    // Called by reel.js as the teaser moves on
    cue(kind, key) {
      const again = where.rounds > 0;
      if (kind === 'open') Object.assign(where, { opening: true, key: 'rsw', phase: 'paint', rounds: 0 });
      if (kind === 'paint') Object.assign(where, { opening: false, key, phase: 'paint' });
      if (kind === 'written') where.phase = 'written';
      if (kind === 'leave') where.phase = 'leaving';
      if (kind === 'written' && key === 'rsw') where.rounds++;
      if (!on) return;
      if (kind === 'open') {
        live.cue('open');
        if (again) live.cue('break'); // a replay: back to the clock
      }
      if (kind === 'paint') {
        live.cue('open');
        if (key === 'rsw' && again) live.cue('break');
      }
      if (kind === 'build') live.cue('build');
      if (kind === 'written' && key === 'rsw') live.cue('drop'); // the channels after it land on the score's own hits
      if (kind === 'leave') live.cue('muffle');
    },
    // How fast the brush is moving, 0 to 1
    brush(speed) {
      if (!on || !swishGain) return;
      const t = ctx.currentTime;
      swishGain.gain.setTargetAtTime(Math.min(1, speed) * 0.15, t, 0.03);
      swishFilter.frequency.setTargetAtTime(900 + 1600 * Math.min(1, speed), t, 0.05);
    },
    engine, // for the offline render test
    SHOW: { STEP, BAR, LEVEL, ROUND },
  };
})();

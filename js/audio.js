/* =========================================================
   Optional page sound – plain Web Audio API, no libraries.

   - OFF until the visitor chooses. A first visit shows a prompt ("This site has sound"); the
     answer is a click, so the browser lets sound start at once. The choice is remembered: "on"
     starts again on the next visit with the first click, tap or key press (or on load where the
     browser allows it), "off" stays silent. Audio files are requested only when sound starts.
   - assets/audio/manifest.json maps slot -> file. Slots without a file use the
     synthesized placeholders below. Only files listed in the manifest are requested.
   - Ambience works like game snapshots: a base pad for the whole page plus one
     project layer (Revenge Code VR / Roots of the Valley) crossfaded by scroll position.
   ========================================================= */
(function () {
  "use strict";

  var AC = window.AudioContext || window.webkitAudioContext;
  var btn = document.querySelector(".sound-toggle");
  if (!AC || !btn) return;

  document.documentElement.classList.add("has-audio");

  var KEY = "vb-sound";          // "on" | "off"
  var BASE = "assets/audio/";
  var SLOTS = ["hover", "click", "open", "close", "toggle_on", "toggle_off", "copy", "section", "trailer",
               "amb_base", "amb_revenge", "amb_roots"];
  // UI slots with scene variants: "<slot>_revenge" / "<slot>_roots" (e.g. "click_roots").
  // Lookup in play(): file for the variant -> file for the base slot -> synth variant -> synth base.
  var SCENE_SLOTS = ["hover", "click", "section", "open", "close"];
  var SCENES = ["revenge", "roots"];
  var VARIED = { hover: true, click: true }; // small random pitch change per play (about +-3 %)
  SCENE_SLOTS.forEach(function (s) { SCENES.forEach(function (sc) { SLOTS.push(s + "_" + sc); }); });
  var ACCENT = "#ff7a33"; // fallback; the live value is the CSS --accent of the current scene
  var GREY = "#5c5f66";

  var mqReduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  function read(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function store(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* private mode */ } }

  // ---------- state ----------
  var on = false;      // sound is on (user choice, this session)
  var armed = false;   // was on last visit; waits for the first gesture
  var ctx = null, master = null, analyser = null, uiBus = null, ambBus = null, noiseBuf = null;
  var buffers = {};
  var manifestPromise = null;
  var layers = null;   // { base, revenge, roots }
  var stopTimer = 0;
  var trailerDucked = false, trailerInView = false;
  var scene = document.documentElement.dataset.scene || "default"; // dominant scene (js/main.js, "scenechange")
  // One-shot when the visitor scrolls into another section. Off for now: set to true to bring
  // it back (slots "section", "section_revenge", "section_roots" stay in place).
  var SECTION_SOUND = false;
  var lastUi = null;   // { slot, scene, source } of the last one-shot, for VBAudio.status()

  // ---------- audio graph ----------
  function ensureContext() {
    if (ctx) return;
    try { ctx = new AC({ latencyHint: "interactive" }); } catch (e) { ctx = new AC(); }

    master = ctx.createGain();
    master.gain.value = 0;

    var limiter = ctx.createDynamicsCompressor(); // gentle safety limiter
    limiter.threshold.value = -12;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;
    analyser.minDecibels = -96;
    analyser.maxDecibels = -30;

    uiBus = ctx.createGain();
    uiBus.gain.value = 1.4; // UI one-shots peak around -16 dBFS
    ambBus = ctx.createGain();
    uiBus.connect(master);
    ambBus.connect(master);
    master.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(ctx.destination);

    // 12 s of noise: long enough that the looped ambience beds do not repeat audibly
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 12, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // The browser can suspend or interrupt a running context on its own (audio device change,
    // phone call, sleep). Bring it back, or wait for the next gesture if it needs one.
    ctx.onstatechange = function () {
      if (!on || document.hidden || ctx.state === "closed") return;
      if (ctx.state === "running") { // back again, whichever way it was resumed
        ramp(master.gain, 1, 0.12);
        scheduleEvents();
        startViz();
        return;
      }
      try {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () { /* needs a gesture */ });
      } catch (e) { /* needs a gesture */ }
      addArm();
    };
  }

  function live() { return on && ctx && ctx.state === "running" && !document.hidden; }

  function ramp(param, value, timeConstant, delay) {
    var t = ctx.currentTime + (delay || 0);
    param.cancelScheduledValues(ctx.currentTime);
    param.setValueAtTime(param.value, ctx.currentTime);
    param.setTargetAtTime(value, t, timeConstant);
  }

  // node helpers
  function gain(v, dest) { var g = ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }
  function filter(type, freq, q) { var f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q != null) f.Q.value = q; return f; }
  function osc(type, freq) { var o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; return o; }
  function noise(loop) { var s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = !!loop; return s; }
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function cleanup(nodes, last) {
    last.onended = function () { nodes.forEach(function (n) { try { n.disconnect(); } catch (e) { /* already */ } }); };
  }

  // ---------- one-shots (synth placeholders) ----------
  // Peaks roughly -20 to -30 dBFS; the hover tick is the quietest.
  // Each builder gets (t, r): start time and pitch ratio (r is only varied for hover / click).
  var SYNTH = {
    hover: function (t, r) {
      r = r || 1;
      var out = gain(1, uiBus);
      var n = noise(), bp = filter("bandpass", 3200 * r, 1.4), ng = gain(0, out);
      env(ng, t, 0.12, 0.002, 0.03);
      n.connect(bp); bp.connect(ng);
      n.start(t, Math.random() * 1.5); n.stop(t + 0.05);
      var o = osc("sine", 1800 * r), og = gain(0, out);
      env(og, t, 0.012, 0.002, 0.035);
      o.connect(og); o.start(t); o.stop(t + 0.06);
      cleanup([n, bp, ng, o, og, out], o);
    },
    click: function (t, r) {
      r = r || 1;
      var o = osc("sine", 900 * r), g = gain(0, uiBus);
      o.frequency.setValueAtTime(900 * r, t);
      o.frequency.exponentialRampToValueAtTime(300 * r, t + 0.07);
      env(g, t, 0.09, 0.003, 0.07);
      o.connect(g); o.start(t); o.stop(t + 0.1);
      cleanup([o, g], o);
    },
    // card expanded / collapsed: softer rising / falling relatives of the click
    open: function (t) { glide(t, 360, 760); },
    close: function (t) { glide(t, 760, 360); },

    // --- Roots of the Valley: wooden ---
    hover_roots: function (t, r) { knock(t, 2100 * (r || 1), 0.014, 0.02); },
    click_roots: function (t, r) { knock(t, 640 * (r || 1), 0.042, 0.08); },
    open_roots: function (t) { knock(t, 520, 0.04, 0.06); knock(t + 0.075, 700, 0.036, 0.06); },
    close_roots: function (t) { knock(t, 700, 0.04, 0.06); knock(t + 0.075, 520, 0.036, 0.06); },
    section_roots: function (t) {
      // lower, darker swell than the default one, with a soft low body
      var n = noise(), lp = filter("lowpass", 160, 0.6), g = gain(0, uiBus);
      lp.frequency.setValueAtTime(160, t);
      lp.frequency.exponentialRampToValueAtTime(800, t + 0.24);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.17);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      n.connect(lp); lp.connect(g);
      n.start(t, Math.random() * 1.5); n.stop(t + 0.4);
      cleanup([n, lp, g], n);
      var o = osc("triangle", 92), og = gain(0, uiBus);
      o.frequency.setValueAtTime(92, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 0.3);
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(0.02, t + 0.17);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      o.connect(og); o.start(t); o.stop(t + 0.4);
      cleanup([o, og], o);
    },

    // --- Revenge Code VR: military / modern HUD ---
    hover_revenge: function (t, r) {
      keyTick(t, 6000, 0.05);
      blip(t, "square", 3400 * (r || 1), 0, 0.008, 0.014, 3);
    },
    click_revenge: function (t, r) {
      r = r || 1;
      keyTick(t, 3500, 0.06);
      blip(t + 0.004, "square", 1320 * r, 1760 * r, 0.035, 0.04, 2.5);
    },
    open_revenge: function (t) {
      keyTick(t, 4000, 0.04);
      blip(t, "square", 880, 0, 0.03, 0.045, 2.5);
      blip(t + 0.06, "square", 1320, 0, 0.03, 0.05, 2.5);
    },
    close_revenge: function (t) {
      keyTick(t, 4000, 0.04);
      blip(t, "square", 1320, 0, 0.03, 0.045, 2.5);
      blip(t + 0.06, "square", 880, 0, 0.03, 0.05, 2.5);
    },
    section_revenge: function (t) {
      // short narrow sweep with a little buzz: harsher than the default swell
      var n = noise(), o = osc("sawtooth", 110), og = gain(0.3), bp = filter("bandpass", 500, 2.5), g = gain(0, uiBus);
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.exponentialRampToValueAtTime(4200, t + 0.2);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      n.connect(bp); o.connect(og); og.connect(bp); bp.connect(g);
      n.start(t, Math.random() * 1.5); o.start(t);
      n.stop(t + 0.26); o.stop(t + 0.26);
      cleanup([n, o, og, bp, g], n);
    },
    toggle_on: function (t) { notes(t, [660, 990]); },
    toggle_off: function (t) { notes(t, [990, 660]); },
    copy: function (t) {
      [[1175, 0], [1568, 0.075]].forEach(function (s, i, all) {
        var t0 = t + s[1], out = gain(1, uiBus);
        var a = osc("sine", s[0]), ag = gain(0, out);
        var b = osc("sine", s[0] * 2.76), bg = gain(0, out);
        env(ag, t0, 0.042, 0.004, 0.4);
        env(bg, t0, 0.011, 0.003, 0.22);
        a.connect(ag); b.connect(bg);
        a.start(t0); b.start(t0); a.stop(t0 + 0.45); b.stop(t0 + 0.45);
        cleanup([a, ag, b, bg, out], a);
      });
    },
    section: function (t) {
      var n = noise(), lp = filter("lowpass", 300, 0.7), g = gain(0, uiBus);
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(2000, t + 0.22);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.15);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      n.connect(lp); lp.connect(g);
      n.start(t, Math.random() * 1.5); n.stop(t + 0.34);
      cleanup([n, lp, g], n);
    },
    trailer: function (t) {
      var o = osc("sine", 140), og = gain(0, uiBus);
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.2);
      env(og, t, 0.11, 0.004, 0.4);
      o.connect(og); o.start(t); o.stop(t + 0.45);
      cleanup([o, og], o);

      var n = noise(), bp = filter("bandpass", 500, 2), ng = gain(0, uiBus);
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.exponentialRampToValueAtTime(5000, t + 0.6);
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.exponentialRampToValueAtTime(0.08, t + 0.55);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.63);
      n.connect(bp); bp.connect(ng);
      n.start(t); n.stop(t + 0.65);
      cleanup([n, bp, ng], n);
    }
  };

  function notes(t, freqs) {
    freqs.forEach(function (f, i) {
      var t0 = t + i * 0.085, o = osc("triangle", f), g = gain(0, uiBus);
      env(g, t0, 0.08, 0.004, 0.12);
      o.connect(g); o.start(t0); o.stop(t0 + 0.15);
      cleanup([o, g], o);
    });
  }

  function glide(t, f0, f1) {
    var o = osc("sine", f0), g = gain(0, uiBus);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + 0.08);
    env(g, t, 0.06, 0.01, 0.09);
    o.connect(g); o.start(t); o.stop(t + 0.12);
    cleanup([o, g], o);
  }

  // Wood block: a few inharmonic partials with a very fast decay (higher ones die first)
  // plus a tiny band-limited noise transient for the strike.
  var WOOD = [[1, 1, "triangle"], [2.32, 0.5, "sine"], [4.25, 0.22, "sine"]]; // [ratio, level, wave]
  function knock(t, f, peak, decay) {
    var out = gain(1, uiBus), nodes = [out], first = null;
    WOOD.forEach(function (p, i) {
      var fp = f * p[0], o = osc(p[2], fp), g = gain(0, out);
      o.frequency.setValueAtTime(fp * 1.02, t);
      o.frequency.exponentialRampToValueAtTime(fp, t + 0.01);
      env(g, t, peak * p[1], 0.0015, decay / (1 + i));
      o.connect(g); o.start(t); o.stop(t + decay + 0.03);
      nodes.push(o, g);
      if (!first) first = o;
    });
    var n = noise(), bp = filter("bandpass", Math.min(f * 3, 8000), 1.6), ng = gain(0, out);
    env(ng, t, peak * 0.8, 0.0008, 0.01);
    n.connect(bp); bp.connect(ng);
    n.start(t, Math.random() * 1.5); n.stop(t + 0.025);
    nodes.push(n, bp, ng);
    cleanup(nodes, first);
  }

  // HUD blip: square / triangle through a bandpass, optional pitch step at 40 % of its length.
  function blip(t, type, f0, f1, peak, dur, q) {
    var o = osc(type, f0), bp = filter("bandpass", f0, q), g = gain(0, uiBus);
    if (f1) {
      o.frequency.setValueAtTime(f0, t);
      o.frequency.setValueAtTime(f1, t + dur * 0.4);
      bp.frequency.setValueAtTime(f0, t);
      bp.frequency.setValueAtTime(f1, t + dur * 0.4);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.setValueAtTime(peak, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(bp); bp.connect(g); o.start(t); o.stop(t + dur + 0.01);
    cleanup([o, bp, g], o);
  }

  // radio-key style noise tick
  function keyTick(t, freq, peak) {
    var n = noise(), bp = filter("bandpass", freq, 1.2), g = gain(0, uiBus);
    env(g, t, peak, 0.0005, 0.006);
    n.connect(bp); bp.connect(g);
    n.start(t, Math.random() * 1.5); n.stop(t + 0.015);
    cleanup([n, bp, g], n);
  }

  // Scene of a sound: the project card it happened in, otherwise the dominant scene.
  function sceneOf(el) {
    var zone = el && el.closest ? el.closest("[data-scene-zone]") : null;
    var z = zone ? zone.getAttribute("data-scene-zone") : "";
    return z === "revenge" || z === "roots" ? z : scene;
  }

  // play(slot, sc): sc = scene for slots with variants (defaults to the dominant scene).
  function play(slot, sc) {
    if (!live()) return null;
    sc = sc || scene;
    var variant = SCENE_SLOTS.indexOf(slot) !== -1 && SCENES.indexOf(sc) !== -1 ? slot + "_" + sc : "";
    var name = variant && buffers[variant] ? variant
      : buffers[slot] ? slot
      : variant && SYNTH[variant] ? variant
      : SYNTH[slot] ? slot : "";
    if (!name) return null;
    var t = ctx.currentTime + 0.005;
    var r = VARIED[slot] ? 1 + (Math.random() * 2 - 1) * 0.03 : 1;
    var source = buffers[name] ? "file" : "synth";
    if (source === "file") {
      var s = ctx.createBufferSource(), g = gain(1, uiBus);
      s.buffer = buffers[name];
      s.playbackRate.value = r;
      s.connect(g); s.start(t);
      cleanup([s, g], s);
    } else {
      SYNTH[name](t, r);
    }
    lastUi = { slot: name, scene: sc, source: source };
    return lastUi;
  }

  // ---------- ambience (synth placeholders) ----------
  // Peak targets (measured at the output): default bed ~ -24 dBFS, project layer ~ -21 dBFS
  // (with the bed ~17 dB down underneath). Each builder connects into `out` (the layer gain)
  // and returns { nodes: [...to stop], fx: {...} }.
  // The slow movement inside each layer is kept shallow (single modulations around 6 dB), so a
  // layer is heard as one continuous loop and never sinks to silence between swells.
  var LEVEL = { base: 0.034, revenge: 0.04, roots: 0.075 };

  var AMB = {
    amb_base: function (out) {
      var lp = filter("lowpass", 560, 0.5), lvl = gain(LEVEL.base, out);
      lp.connect(lvl);
      var nodes = [lp, lvl];
      [["triangle", 110, 0.6], ["sine", 110.4, 0.2], ["sine", 164.8, 0.2], ["sine", 220.4, 0.08]].forEach(function (v) {
        var o = osc(v[0], v[1]), g = gain(v[2], lp);
        o.connect(g);
        nodes.push(o, g);
      });
      var lfo = osc("sine", 0.06), depth = gain(240, lp.frequency);
      lfo.connect(depth);
      nodes.push(lfo, depth);
      return { nodes: nodes };
    },

    amb_revenge: function (out) {
      var lvl = gain(LEVEL.revenge, out);
      // slowly pulsing low drone
      var drone = gain(0.65, lvl);
      var pulse = osc("sine", 0.45), pulseDepth = gain(0.18, drone.gain);
      pulse.connect(pulseDepth);
      var sub = osc("sine", 55), subG = gain(0.7, drone);
      var sub2 = osc("sine", 55.6), sub2G = gain(0.2, drone);
      var fifth = osc("sawtooth", 82.4), fifthLp = filter("lowpass", 380, 2), fifthG = gain(0.22, drone);
      var sweep = osc("sine", 0.09), sweepDepth = gain(160, fifthLp.frequency);
      sub.connect(subG); sub2.connect(sub2G);
      fifth.connect(fifthLp); fifthLp.connect(fifthG);
      sweep.connect(sweepDepth);
      // tension a semitone apart, in the range small speakers can play (the sub alone is inaudible there)
      var tenA = osc("sawtooth", 220), tenB = osc("sawtooth", 233.1), tenLp = filter("lowpass", 600, 0.8), tenG = gain(0.2, drone);
      tenA.connect(tenLp); tenB.connect(tenLp); tenLp.connect(tenG);
      // engine-room air
      var air = noise(true), airBp = filter("bandpass", 430, 0.9), airG = gain(0.6, lvl);
      var airLfo = osc("sine", 0.05), airDepth = gain(0.2, airG.gain);
      air.connect(airBp); airBp.connect(airG); airLfo.connect(airDepth);
      // distant rumble
      var n = noise(true), nLp = filter("lowpass", 90, 0.7), nG = gain(0.6, lvl);
      var rum = osc("sine", 0.07), rumDepth = gain(0.2, nG.gain);
      n.connect(nLp); nLp.connect(nG); rum.connect(rumDepth);
      // echo line for the sonar pings
      var echoIn = gain(1), delay = ctx.createDelay(1), fb = gain(0.38), echoOut = gain(0.55, out);
      delay.delayTime.value = 0.42;
      echoIn.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(echoOut);
      return {
        nodes: [lvl, drone, pulse, pulseDepth, sub, subG, sub2, sub2G, fifth, fifthLp, fifthG, sweep, sweepDepth,
                tenA, tenB, tenLp, tenG, air, airBp, airG, airLfo, airDepth,
                n, nLp, nG, rum, rumDepth, echoIn, delay, fb, echoOut],
        fx: { echo: echoIn }
      };
    },

    amb_roots: function (out) {
      var lvl = gain(LEVEL.roots, out);
      // wind
      var n = noise(true), hp = filter("highpass", 800, 0.5), lp = filter("lowpass", 4500, 0.4), g = gain(0.6, lvl);
      n.connect(hp); hp.connect(lp); lp.connect(g);
      var lfo = osc("sine", 0.11), depth = gain(0.25, g.gain);
      var lfo2 = osc("sine", 0.07), depth2 = gain(1500, lp.frequency);
      lfo.connect(depth); lfo2.connect(depth2);
      // soft water bed
      var w = noise(true), wBp = filter("bandpass", 520, 0.6), wLp = filter("lowpass", 1400, 0.5), wG = gain(0.9, lvl);
      w.connect(wBp); wBp.connect(wLp); wLp.connect(wG);
      var bab1 = osc("sine", 5.3), bab1D = gain(0.15, wG.gain);
      var bab2 = osc("sine", 3.1), bab2D = gain(180, wBp.frequency);
      bab1.connect(bab1D); bab2.connect(bab2D);
      return { nodes: [lvl, n, hp, lp, g, lfo, depth, lfo2, depth2, w, wBp, wLp, wG, bab1, bab1D, bab2, bab2D] };
    }
  };

  // occasional events on the synth project layers
  var EVENTS = {
    revenge: function (L) {
      var t = ctx.currentTime + 0.02;
      if (Math.random() < 0.55) {
        // sonar ping with echo
        var o = osc("sine", 1240), o2 = osc("sine", 2480), g = gain(0, L.out), g2 = gain(0, L.out);
        env(g, t, 0.032, 0.005, 1.4);
        env(g2, t, 0.007, 0.004, 0.6);
        o.connect(g); o2.connect(g2);
        if (L.fx && L.fx.echo) g.connect(L.fx.echo);
        o.start(t); o2.start(t); o.stop(t + 1.5); o2.stop(t + 1.5);
        cleanup([o, o2, g, g2], o);
      } else {
        // radio static burst
        var n = noise(), bp = filter("bandpass", 2200, 0.8), hp = filter("highpass", 900, 0.7), sg = gain(0, L.out);
        var dur = 0.25 + Math.random() * 0.35;
        sg.gain.setValueAtTime(0, t);
        for (var x = 0; x < dur; x += 0.015 + Math.random() * 0.02) {
          sg.gain.setValueAtTime(Math.random() < 0.7 ? 0.015 + Math.random() * 0.025 : 0, t + x);
        }
        sg.gain.setValueAtTime(0, t + dur);
        n.connect(bp); bp.connect(hp); hp.connect(sg);
        n.start(t, Math.random()); n.stop(t + dur + 0.02);
        cleanup([n, bp, hp, sg], n);
      }
    },
    roots: function (L) {
      var t = ctx.currentTime + 0.02;
      var f = 2000 + Math.random() * 2000;
      var count = 1 + Math.floor(Math.random() * 4);
      for (var i = 0; i < count; i++) chirp(L, t + i * (0.09 + Math.random() * 0.06), f * (0.95 + Math.random() * 0.1));
    }
  };
  var EVENT_GAP = { revenge: [3500, 7000], roots: [1500, 4000] };
  var eventTimers = { revenge: 0, roots: 0 };

  function chirp(L, t, f) {
    var o = osc("sine", f), g = gain(0, L.out);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.3, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(f * 0.9, t + 0.1);
    env(g, t, 0.022, 0.006, 0.1);
    o.connect(g); o.start(t); o.stop(t + 0.13);
    cleanup([o, g], o);
  }

  function scheduleEvents() {
    ["revenge", "roots"].forEach(function (name) {
      var L = layers && layers[name];
      if (!live() || !L || !L.synth || L.target < 0.05) {
        clearTimeout(eventTimers[name]);
        eventTimers[name] = 0;
        return;
      }
      if (eventTimers[name]) return;
      var gap = EVENT_GAP[name];
      eventTimers[name] = setTimeout(function () {
        eventTimers[name] = 0;
        var cur = layers && layers[name];
        if (live() && cur && cur.target >= 0.05) EVENTS[name](cur);
        scheduleEvents();
      }, gap[0] + Math.random() * (gap[1] - gap[0]));
    });
  }

  function stopEvents() {
    clearTimeout(eventTimers.revenge);
    clearTimeout(eventTimers.roots);
    eventTimers.revenge = eventTimers.roots = 0;
  }

  // Encoders (MP3, AAC) pad a file with silence at both ends, which would be heard as a gap on
  // every pass. Loop only the part between the first and the last audible sample.
  function loopBounds(buf) {
    var n = buf.length, first = n, last = -1, EPS = 1e-4;
    for (var c = 0; c < buf.numberOfChannels; c++) {
      var d = buf.getChannelData(c), i = 0, j = n - 1;
      while (i < first && Math.abs(d[i]) < EPS) i++;
      while (j > last && Math.abs(d[j]) < EPS) j--;
      if (i < first) first = i;
      if (j > last) last = j;
    }
    if (last - first < buf.sampleRate * 0.5) return null; // silent or too short: loop the whole file
    return { start: first / buf.sampleRate, end: (last + 1) / buf.sampleRate };
  }

  // Every ambience layer runs as an endless loop from the moment sound is switched on; the
  // scene only changes how loud each one is (see updateMix).
  function makeLayer(slot) {
    var out = gain(0, ambBus), built;
    if (buffers[slot]) {
      var s = ctx.createBufferSource(), bounds = loopBounds(buffers[slot]);
      s.buffer = buffers[slot]; s.loop = true;
      if (bounds) { s.loopStart = bounds.start; s.loopEnd = bounds.end; }
      s.connect(out);
      s.start(0, bounds ? bounds.start : 0);
      built = { nodes: [s] };
    } else {
      built = AMB[slot](out);
      built.nodes.forEach(function (n) {
        if (!n.start) return;
        // looped noise beds start at different spots, so no two of them play the same noise
        if (n.buffer === noiseBuf) n.start(0, Math.random() * noiseBuf.duration);
        else n.start();
      });
    }
    var nodes = built.nodes;
    return {
      out: out,
      fx: built.fx || null,
      target: 0,
      synth: !buffers[slot],
      stop: function () {
        nodes.forEach(function (n) {
          try { if (n.stop) n.stop(); } catch (e) { /* not started */ }
          try { n.disconnect(); } catch (e) { /* already */ }
        });
        out.disconnect();
      }
    };
  }

  function startLayers() {
    if (layers || !ctx) return;
    layers = { base: makeLayer("amb_base"), revenge: makeLayer("amb_revenge"), roots: makeLayer("amb_roots") };
    updateMix(0.45); // fade in over ~1.5 s
  }

  function stopLayers() {
    stopEvents();
    if (!layers) return;
    layers.base.stop(); layers.revenge.stop(); layers.roots.stop();
    layers = null;
  }

  function setTarget(layer, v, timeConstant) {
    var changed = Math.abs(layer.target - v) >= 0.005 ||
      ((v === 0 || v === 1) && layer.target !== v); // always land exactly on 0 / 1
    if (!changed) return;
    layer.target = v;
    ramp(layer.out.gain, v, timeConstant);
  }

  // The mix follows the smoothed scene weights from js/main.js ("sceneweights"), so the
  // ambience morphs together with the colours. The bed is ducked by up to ~17 dB in
  // proportion to the project weights, so a project scene sounds like its own place and the
  // bed only keeps the floor from going empty.
  var BED_DUCK = 0.86;
  var weights = (window.VBScene && window.VBScene.weights()) || { "default": 1, revenge: 0, roots: 0 };

  function updateMix(timeConstant) {
    if (!layers || !ctx) return;
    var tc = timeConstant || 0.06;
    var duck = trailerDucked && trailerInView;
    var wr = weights.revenge || 0, wt = weights.roots || 0;
    setTarget(layers.base, duck ? 0 : Math.max(0, 1 - BED_DUCK * (wr + wt)), tc);
    setTarget(layers.revenge, duck ? 0 : wr, tc);
    setTarget(layers.roots, duck ? 0 : wt, tc);
    scheduleEvents();
  }

  // ---------- manifest ----------
  function decode(ab) {
    return new Promise(function (resolve, reject) {
      var p = ctx.decodeAudioData(ab, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
  }

  function loadManifest() {
    if (manifestPromise) return manifestPromise;
    manifestPromise = fetch(BASE + "manifest.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; })
      .then(function (m) {
        var jobs = [];
        SLOTS.forEach(function (slot) {
          var file = m && typeof m[slot] === "string" ? m[slot].trim() : "";
          if (!file || file.indexOf("..") !== -1 || !/^[\w][\w\-. \/]*$/.test(file)) return;
          jobs.push(
            fetch(BASE + encodeURI(file))
              .then(function (r) { if (!r.ok) throw new Error(); return r.arrayBuffer(); })
              .then(decode)
              .then(function (b) { buffers[slot] = b; })
              .catch(function () { /* keep the synth placeholder */ })
          );
        });
        return Promise.all(jobs);
      });
    return manifestPromise;
  }

  // ---------- on / off ----------
  function enable(opts) {
    opts = opts || {};
    clearTimeout(stopTimer);
    ensureContext();
    on = true;
    armed = false;
    store(KEY, "on");
    renderToggle();
    var resumed = ctx.state === "running" ? Promise.resolve() : ctx.resume();
    Promise.resolve(resumed).then(function () {
      if (!on || ctx.state !== "running") return;
      removeArm();
      ramp(master.gain, 1, 0.02); // quick, click-free; ambience fades in on its own layer gains
      if (!opts.silent) play("toggle_on");
      return loadManifest().then(function () {
        if (!on) return;
        startLayers();
        startViz();
      });
    }).catch(function () { /* blocked until a gesture */ });
  }

  function disable() {
    var wasLive = live();
    if (wasLive) play("toggle_off");
    on = false;
    armed = false;
    store(KEY, "off");
    removeArm();
    stopEvents();
    stopViz();
    renderToggle();
    if (!ctx) return;
    ramp(master.gain, 0, 0.08, wasLive ? 0.25 : 0);
    clearTimeout(stopTimer);
    stopTimer = setTimeout(function () {
      if (on) return;
      stopLayers();
      ctx.suspend();
    }, wasLive ? 800 : 60);
  }

  // Some browsers already allow playback on load (a site the visitor uses often, or one they
  // allowed): start right away there. Everywhere else the context stays suspended until a gesture.
  function tryAutostart() {
    if (document.hidden) return; // opened in a background tab: wait for the first gesture instead
    try {
      ensureContext();
      if (ctx.state === "running") { enable({ silent: true }); return; }
      var p = ctx.resume();
      if (p && p.then) {
        p.then(function () { if (armed && ctx.state === "running") enable({ silent: true }); })
          .catch(function () { /* blocked until a gesture */ });
      }
    } catch (e) { /* no audio */ }
  }

  btn.addEventListener("click", function () {
    hidePrompt();
    if (on || armed) disable(); else enable();
  });

  // "armed": sound was chosen on an earlier visit; start on the first gesture (autoplay rule)
  var GESTURES = ["pointerdown", "pointerup", "keydown"];
  function onGesture(e) {
    if (btn.contains(e.target)) return;
    if (e.type === "keydown" && e.key === "Escape") return;
    if (armed) enable({ silent: true });
    else if (on && ctx && ctx.state !== "running" && !document.hidden) ctx.resume();
    else removeArm();
  }
  function addArm() { GESTURES.forEach(function (t) { document.addEventListener(t, onGesture, true); }); }
  function removeArm() { GESTURES.forEach(function (t) { document.removeEventListener(t, onGesture, true); }); }

  document.addEventListener("visibilitychange", function () {
    if (!ctx || !on) return;
    clearTimeout(stopTimer);
    if (document.hidden) {
      stopEvents();
      stopViz();
      ramp(master.gain, 0, 0.04);
      stopTimer = setTimeout(function () { if (document.hidden && ctx) ctx.suspend(); }, 250);
    } else {
      addArm(); // if the browser refuses to resume without a gesture, the next one does it
      ctx.resume().then(function () {
        if (!on || document.hidden) return;
        ramp(master.gain, 1, 0.12);
        scheduleEvents();
        startViz();
      }).catch(function () { /* waits for a gesture */ });
    }
  });

  // ---------- UI sounds ----------
  // Scene: inside a project card ([data-scene-zone]) the card's scene, elsewhere the dominant one.
  var HOVER_SEL = "a, button, [data-disclosure], .mini, .services > li, .loop, .video__facade";
  var hoverEl = null, lastHover = 0;

  document.addEventListener("pointerover", function (e) {
    if (e.pointerType !== "mouse") return; // no hover sounds on touch / pen
    var el = e.target.closest && e.target.closest(HOVER_SEL);
    // an expandable card is one hover target (its toggle covers the head), links inside keep their own tick
    var card = el && el.tagName !== "A" && el.closest("[data-disc]");
    if (card) el = card;
    if (!el || el === hoverEl) return;
    hoverEl = el;
    var t = performance.now();
    if (t - lastHover < 70) return;
    lastHover = t;
    play("hover", sceneOf(el));
  });
  document.addEventListener("pointerout", function (e) {
    if (hoverEl && !(e.relatedTarget && hoverEl.contains(e.relatedTarget))) hoverEl = null;
  });

  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("a, button");
    if (!el || btn.contains(el) || el.closest(".sound-prompt")) return;
    if (el.classList.contains("js-copy")) return; // chime plays on "vb:copied" (successful copy)
    if (el.matches && el.matches("[data-disclosure]")) return; // open / close plays on "vb:disclosure"
    if (el.classList.contains("video__facade") && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) {
      play("trailer");
      trailerDucked = true;
      trailerInView = true;
      updateMix(0.45);
      return;
    }
    play("click", sceneOf(el));
  }, true);

  document.addEventListener("vb:copied", function () { play("copy"); });

  // expandable cards: dispatched on the [data-disclosure] toggle, detail.open = new state
  document.addEventListener("vb:disclosure", function (e) {
    play(e.detail && e.detail.open ? "open" : "close", sceneOf(e.target));
  });

  document.addEventListener("sceneweights", function (e) {
    if (e.detail) weights = e.detail;
    updateMix(0.06);
  });

  document.addEventListener("scenechange", function (e) {
    scene = (e.detail && e.detail.scene) || document.documentElement.dataset.scene || "default";
    if (!raf) { drawStatic(); setTimeout(function () { if (!raf) drawStatic(); }, 750); } // follow the accent colour
  });

  // ---------- scroll-driven mix ----------
  if ("IntersectionObserver" in window) {
    // keep ambience down while the started trailer is on screen
    var trailer = document.querySelector(".video[data-yt]");
    if (trailer) {
      new IntersectionObserver(function (entries) {
        trailerInView = entries[0].isIntersecting;
        updateMix(0.45);
      }).observe(trailer);
    }

    // soft swell when a new section reaches the middle of the screen (SECTION_SOUND, off for now)
    if (SECTION_SOUND) {
      var currentSection = null, lastSwell = 0;
      var sectionObs = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting || e.target.id === currentSection) return;
          var first = currentSection === null;
          currentSection = e.target.id;
          var t = performance.now();
          if (!first && t - lastSwell > 500) { lastSwell = t; play("section", scene); }
        });
      }, { rootMargin: "-45% 0px -50% 0px" });
      document.querySelectorAll("main > section[id]").forEach(function (s) { sectionObs.observe(s); });
    }
  }

  // ---------- toggle visualizer ----------
  var canvas = btn.querySelector(".sound-toggle__viz");
  var g2d = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  var raf = 0, freq = null;
  var GROUPS = [[0, 2], [2, 4], [4, 9], [9, 20], [20, 56]]; // analyser bins (~190 Hz each)

  function sizeCanvas() {
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(18 * dpr);
    canvas.height = Math.round(14 * dpr);
  }

  function drawBars(levels, color, alpha) {
    if (!g2d) return;
    var w = canvas.width, h = canvas.height, n = levels.length;
    var gap = w * 0.09, bw = (w - gap * (n - 1)) / n, min = h * 0.14;
    g2d.clearRect(0, 0, w, h);
    g2d.globalAlpha = alpha == null ? 1 : alpha;
    g2d.fillStyle = color;
    for (var i = 0; i < n; i++) {
      var bh = Math.max(min, levels[i] * h);
      g2d.fillRect(i * (bw + gap), (h - bh) / 2, bw, bh);
    }
    g2d.globalAlpha = 1;
  }

  function accentColor() {
    var v = window.getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    return v || ACCENT;
  }

  function drawStatic() {
    if (on) drawBars([0.35, 0.65, 0.9, 0.6, 0.35], accentColor());
    else if (armed) drawBars([0.35, 0.65, 0.9, 0.6, 0.35], accentColor(), 0.5);
    else drawBars([0, 0, 0, 0, 0], GREY);
  }

  function frame() {
    raf = window.requestAnimationFrame(frame);
    analyser.getByteFrequencyData(freq);
    var levels = GROUPS.map(function (r) {
      var sum = 0;
      for (var i = r[0]; i < r[1]; i++) sum += freq[i];
      return Math.pow(sum / (r[1] - r[0]) / 255, 0.8);
    });
    drawBars(levels, accentColor());
  }

  function startViz() {
    if (raf || !on || !analyser || document.hidden) return;
    if (mqReduce.matches || !g2d) { drawStatic(); return; }
    freq = new Uint8Array(analyser.frequencyBinCount);
    frame();
  }

  function stopViz() {
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
    drawStatic();
  }

  function renderToggle() {
    btn.setAttribute("aria-pressed", on || armed ? "true" : "false");
    btn.classList.toggle("is-on", on);
    btn.classList.toggle("is-armed", armed);
    if (!raf) drawStatic();
  }

  // ---------- first-visit prompt ----------
  var promptEl = document.querySelector(".sound-prompt"), promptTimer = 0;
  function showPrompt() {
    if (!promptEl) return;
    promptTimer = setTimeout(function () { promptEl.hidden = false; }, 900);
    promptEl.addEventListener("click", function (e) {
      var choice = e.target.closest && e.target.closest("[data-sound-choice]");
      if (!choice) return;
      var inside = promptEl.contains(document.activeElement);
      hidePrompt();
      if (inside) { try { btn.focus({ preventScroll: true }); } catch (err) { btn.focus(); } }
      if (choice.getAttribute("data-sound-choice") === "on") enable();
      else store(KEY, "off");
    });
  }
  function hidePrompt() {
    if (!promptEl) return;
    clearTimeout(promptTimer);
    promptEl.hidden = true;
  }

  // ---------- init ----------
  sizeCanvas();
  var saved = read(KEY);
  if (saved === "on") {
    // chosen on an earlier visit: start with the first gesture, or at once where the browser allows it
    armed = true;
    addArm();
    tryAutostart();
  } else if (saved === null) {
    showPrompt(); // first visit: ask
  }
  renderToggle();

  if (mqReduce.addEventListener) {
    mqReduce.addEventListener("change", function () { stopViz(); startViz(); });
  }

  // status for debugging: VBAudio.status(); VBAudio.test("click", "roots") plays a slot if sound is on
  window.VBAudio = {
    test: function (slot, sc) {
      var r = play(String(slot), sc ? String(sc) : scene);
      return r ? { slot: r.slot, scene: r.scene, source: r.source } : null;
    },
    // For level checks: resolves with the output RMS / peak and band energies (dBFS) over ~170 ms.
    measure: function () {
      if (!analyser || !on || !ctx) return null;
      var a = ctx.createAnalyser();
      a.fftSize = 8192;
      a.smoothingTimeConstant = 0;
      analyser.connect(a);
      return new Promise(function (resolve) {
        setTimeout(function () {
          var td = new Float32Array(a.fftSize), fd = new Float32Array(a.frequencyBinCount);
          a.getFloatTimeDomainData(td);
          a.getFloatFrequencyData(fd);
          try { analyser.disconnect(a); } catch (e) { /* already */ }
          var sum = 0, pk = 0;
          for (var i = 0; i < td.length; i++) { sum += td[i] * td[i]; if (Math.abs(td[i]) > pk) pk = Math.abs(td[i]); }
          var hz = ctx.sampleRate / a.fftSize;
          var db = function (x) { return x > 0 ? Math.round(10 * Math.log10(x) * 10) / 10 : null; };
          var band = function (lo, hi) {
            var e = 0;
            for (var k = Math.max(1, Math.floor(lo / hz)); k <= Math.min(fd.length - 1, Math.ceil(hi / hz)); k++) e += Math.pow(10, fd[k] / 10);
            return db(e);
          };
          resolve({ rmsDb: db(sum / td.length), peakDb: db(pk * pk), lowDb: band(20, 150), midDb: band(150, 1000), highDb: band(1000, 8000) });
        }, 400);
      });
    },
    status: function () {
      var peak = 0, sample = 0;
      if (analyser && on) {
        var d = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(d);
        for (var i = 0; i < d.length; i++) if (d[i] > peak) peak = d[i];
        var td = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(td);
        for (var j = 0; j < td.length; j++) if (Math.abs(td[j]) > sample) sample = Math.abs(td[j]);
      }
      return {
        on: on,
        armed: armed,
        context: ctx ? ctx.state : "none",
        layers: layers ? { base: layers.base.target, revenge: layers.revenge.target, roots: layers.roots.target } : null,
        scene: scene,
        lastUi: lastUi ? { slot: lastUi.slot, scene: lastUi.scene, source: lastUi.source } : null,
        analyserPeak: peak,
        // output sample peak of the current ~5 ms window, in dBFS
        windowPeakDb: sample > 0 ? Math.round(20 * Math.log10(sample) * 10) / 10 : null
      };
    }
  };
})();

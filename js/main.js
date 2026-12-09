/* =========================================================
   CONFIG – fill in later. An empty string keeps the link hidden.
   Paths can be relative (e.g. "assets/cv.pdf") or full URLs.
   ========================================================= */
const LINKS = {
  cv: "",        // e.g. "assets/Viktor-Borkovic-CV.pdf"
  linkedin: "",  // e.g. "https://www.linkedin.com/in/your-profile/"
  github: "",    // e.g. "https://github.com/your-username"
};
/* ========================================================= */

(function () {
  "use strict";

  // ---- Secondary links: show only those with a URL ----
  Object.keys(LINKS).forEach(function (key) {
    var url = (LINKS[key] || "").trim();
    if (!url) return;
    document.querySelectorAll('[data-link="' + key + '"]').forEach(function (a) {
      a.href = url;
      if (/^https?:\/\//i.test(url)) a.target = "_blank";
    });
    document.querySelectorAll('[data-link-item="' + key + '"]').forEach(function (li) {
      li.hidden = false;
    });
  });

  // ---- Copy e-mail address ----
  // Icon button: the icon turns into a tick for a moment, the text goes to a status line for screen readers.
  document.querySelectorAll(".js-copy").forEach(function (btn) {
    if (!navigator.clipboard || !window.isSecureContext) return;
    btn.hidden = false;
    var status = btn.parentNode && btn.parentNode.querySelector(".mailbox__status");
    var timer = 0;
    function flash(text, done) {
      if (status) status.textContent = text;
      btn.classList.toggle("is-copied", !!done);
      clearTimeout(timer);
      timer = setTimeout(function () {
        btn.classList.remove("is-copied");
        if (status) status.textContent = "";
      }, 1800);
    }
    btn.addEventListener("click", function () {
      navigator.clipboard.writeText(btn.dataset.copy).then(function () {
        flash("E-mail address copied", true);
        document.dispatchEvent(new CustomEvent("vb:copied")); // js/audio.js plays the copy chime
      }).catch(function () {
        // clipboard blocked: select the address so it can be copied by hand
        var addr = btn.parentNode && btn.parentNode.querySelector(".mailbox__addr");
        if (addr && window.getSelection) {
          var range = document.createRange();
          range.selectNodeContents(addr);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        flash("Address selected, copy it with Ctrl+C", false);
      });
    });
  });

  // ---- Scenes: continuous scroll-driven blend ----
  // Three weights (default / revenge / roots, sum 1) from where the viewport centre is relative to
  // each project card: 1 well inside a card, smoothstep ramps over a blend zone (45 % of the viewport
  // height) centred on the card edges. Adjacent cards share one boundary, so revenge -> roots blends
  // directly without dipping to default. Weights are smoothed over time (~200 ms) unless
  // prefers-reduced-motion is set, and written to --w-default / --w-revenge / --w-roots / --mix-rv.
  // Discrete bits (data-scene, theme-color, "scenechange") follow the dominant scene with hysteresis.
  // A "sceneweights" event carries the smoothed weights (js/audio.js mixes the ambience with them).
  var rootEl = document.documentElement;
  var themeMeta = document.querySelector('meta[name="theme-color"]');
  var THEME_COLOR = { "default": "#0f1012", revenge: "#081214", roots: "#11140c" };
  var NAMES = ["default", "revenge", "roots"];
  var BLEND = 0.45;
  var sceneCards = Array.prototype.slice.call(document.querySelectorAll("[data-scene-zone]"));
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var scene = "default";
  var spans = [], blendPx = 400, vh = window.innerHeight || 800;
  var target = { "default": 1, revenge: 0, roots: 0 };
  var current = { "default": 1, revenge: 0, roots: 0 };
  var written = "";
  rootEl.dataset.scene = scene;

  function smoothstep(x) { return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x); }

  // card positions are cached; re-measured only on resize / layout changes
  function measure() {
    vh = window.innerHeight || document.documentElement.clientHeight;
    blendPx = vh * BLEND;
    var y = window.scrollY;
    var cards = sceneCards.map(function (el) {
      var r = el.getBoundingClientRect();
      return { name: el.dataset.sceneZone, top: r.top + y, bottom: r.bottom + y };
    }).sort(function (a, b) { return a.top - b.top; });
    spans = cards.map(function (c, i) {
      var prev = cards[i - 1], next = cards[i + 1];
      return {
        name: c.name,
        enter: prev && c.top - prev.bottom < blendPx ? (prev.bottom + c.top) / 2 : c.top,
        exit: next && next.top - c.bottom < blendPx ? (c.bottom + next.top) / 2 : c.bottom
      };
    });
  }

  function computeTarget() {
    var c = window.scrollY + vh / 2, half = blendPx / 2, sum = 0;
    target.revenge = 0;
    target.roots = 0;
    spans.forEach(function (s) {
      var w = smoothstep((c - (s.enter - half)) / blendPx) * (1 - smoothstep((c - (s.exit - half)) / blendPx));
      target[s.name] = w;
      sum += w;
    });
    if (sum > 1) { target.revenge /= sum; target.roots /= sum; sum = 1; }
    target["default"] = 1 - sum;
  }

  function setScene(next) {
    if (next === scene) return;
    scene = next;
    rootEl.dataset.scene = next;
    if (themeMeta) themeMeta.setAttribute("content", THEME_COLOR[next] || THEME_COLOR["default"]);
    document.dispatchEvent(new CustomEvent("scenechange", { detail: { scene: next } }));
  }

  function applyWeights() {
    var wr = current.revenge, wt = current.roots, wd = current["default"];
    var key = wr.toFixed(4) + "|" + wt.toFixed(4);
    if (key === written) return;
    written = key;
    var st = rootEl.style;
    st.setProperty("--w-default", wd.toFixed(4));
    st.setProperty("--w-revenge", wr.toFixed(4));
    st.setProperty("--w-roots", wt.toFixed(4));
    st.setProperty("--mix-rv", (wt < 0.9999 ? Math.min(1, wr / (1 - wt)) : 0).toFixed(4));
    // dominant scene with hysteresis: leave the current scene only once its weight drops below 0.4
    if (current[scene] < 0.4) {
      var best = NAMES.reduce(function (a, b) { return current[b] > current[a] ? b : a; }, "default");
      setScene(best);
    }
    document.dispatchEvent(new CustomEvent("sceneweights", { detail: { "default": wd, revenge: wr, roots: wt } }));
  }

  window.VBScene = {
    weights: function () { return { "default": current["default"], revenge: current.revenge, roots: current.roots }; }
  };

  // ---- Scroll progress line (header) ----
  var progressEl = document.querySelector(".scroll-progress");
  function updateProgress() {
    if (!progressEl) return;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    var p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    progressEl.style.transform = "scaleX(" + p.toFixed(4) + ")";
  }

  // one rAF loop: runs on scroll/resize and keeps going until the smoothed weights settle
  var rafId = 0, lastTime = 0;
  function tick(now) {
    rafId = 0;
    computeTarget();
    var dt = lastTime ? Math.min(100, now - lastTime) : 16;
    var k = reduceMotion.matches ? 1 : 1 - Math.exp(-dt / 200);
    var moving = false;
    NAMES.forEach(function (n) {
      var d = target[n] - current[n];
      if (Math.abs(d) < 0.0015) current[n] = target[n];
      else { current[n] += d * k; moving = true; }
    });
    applyWeights();
    updateProgress();
    if (moving) { lastTime = now; rafId = window.requestAnimationFrame(tick); }
    else lastTime = 0;
  }
  function kick() { if (!rafId) rafId = window.requestAnimationFrame(tick); }
  function remeasure() { measure(); kick(); }

  window.addEventListener("scroll", kick, { passive: true });
  window.addEventListener("resize", remeasure);
  window.addEventListener("load", remeasure);
  if ("ResizeObserver" in window) new ResizeObserver(remeasure).observe(document.body);

  // start settled at the current position (no glide on first paint)
  measure();
  computeTarget();
  NAMES.forEach(function (n) { current[n] = target[n]; });
  applyWeights();
  updateProgress();

  // ---- YouTube click-to-load ----
  document.querySelectorAll(".video[data-yt]").forEach(function (box) {
    var id = box.dataset.yt;
    var facade = box.querySelector(".video__facade");
    if (!facade) return;

    facade.addEventListener("click", function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // allow open in new tab
      e.preventDefault();
      var iframe = document.createElement("iframe");
      iframe.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id) + "?autoplay=1&rel=0&playsinline=1";
      iframe.title = "Revenge Code VR – official trailer";
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      box.replaceChildren(iframe);
      iframe.focus();
    });
  });

  // ---- Silent loops ----
  // Videos have preload="none" and `controls` in the HTML (works without JS).
  // With motion allowed: controls are hidden and a loop plays only while on screen
  // (so nothing downloads until it is near the viewport). Under prefers-reduced-motion:
  // no autoplay, controls stay visible.
  var motionOk = window.matchMedia("(prefers-reduced-motion: no-preference)");
  var loops = [];
  var observer = "IntersectionObserver" in window
    ? new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          entry.target._inView = entry.isIntersecting;
          applyLoop(entry.target);
        });
      }, { rootMargin: "120px 0px", threshold: 0.01 })
    : null;

  function syncTile(video) {
    var tile = video.parentNode;
    if (tile && tile.classList && tile.classList.contains("tile")) tile.classList.toggle("has-controls", !!video.controls);
  }

  function applyLoop(video) {
    if (motionOk.matches) {
      video.controls = false;
      if (video._inView) {
        var p = video.play();
        if (p && p.catch) p.catch(function () { video.controls = true; syncTile(video); });
      } else if (!video.paused) {
        video.pause();
      }
    } else {
      if (!video.paused && !video._userStarted) video.pause();
      video.controls = true;
    }
    syncTile(video);
  }

  function registerLoop(video) {
    loops.push(video);
    video.addEventListener("play", function () { if (!motionOk.matches) video._userStarted = true; });
    if (observer) {
      video._inView = false;
      observer.observe(video);
    } else {
      video._inView = true;
    }
    applyLoop(video);
  }

  function unregisterLoop(video) {
    if (observer) observer.unobserve(video);
    var i = loops.indexOf(video);
    if (i !== -1) loops.splice(i, 1);
    video.pause();
  }

  document.querySelectorAll("video.js-loop").forEach(registerLoop);

  var onMotionChange = function () { loops.forEach(applyLoop); };
  if (motionOk.addEventListener) motionOk.addEventListener("change", onMotionChange);
  else if (motionOk.addListener) motionOk.addListener(onMotionChange);

  // ---- Gallery tiles + lightbox ----
  // Every still / loop in .loops and .shots__grid gets a "view larger" button.
  // The lightbox is a native <dialog>: Esc, click outside and the close button close it,
  // arrow keys move within the same gallery, focus returns to the tile.
  var GALLERY_SEL = ".loops, .shots__grid";
  var canDialog = typeof window.HTMLDialogElement === "function";
  var EXPAND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
    '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

  function mediaOf(tile) { return tile.querySelector("img, video"); }
  function labelOf(media) { return (media && (media.getAttribute("alt") || media.getAttribute("aria-label"))) || ""; }

  function makeTile(media) {
    var tile = document.createElement("div");
    tile.className = "tile";
    media.parentNode.insertBefore(tile, media);
    tile.appendChild(media);
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tile__open";
    btn.innerHTML = '<span class="tile__icon">' + EXPAND_ICON + "</span>";
    btn.setAttribute("aria-label", "View larger: " + labelOf(media));
    // e.detail is 0 when the button was activated from the keyboard (Enter / Space)
    btn.addEventListener("click", function (e) { openLightbox(tile, e.detail === 0); });
    tile.appendChild(btn);
    if (media.tagName === "VIDEO") syncTile(media);
    return tile;
  }

  if (canDialog) {
    document.querySelectorAll(GALLERY_SEL).forEach(function (group) {
      Array.prototype.slice.call(group.children).forEach(function (el) {
        if (el.matches("img, video")) makeTile(el);
      });
    });
  }

  var lb = null, lbItems = [], lbIndex = 0, lbOpener = null, lbByKeyboard = false;

  function buildLightbox() {
    if (lb) return lb;
    lb = document.createElement("dialog");
    lb.className = "lightbox";
    lb.setAttribute("aria-label", "Media viewer");
    lb.innerHTML =
      '<figure class="lightbox__figure">' +
        '<div class="lightbox__media"></div>' +
        '<figcaption class="lightbox__caption"><span class="lightbox__count"></span></figcaption>' +
      "</figure>" +
      '<button class="lightbox__btn lightbox__prev" type="button" aria-label="Previous"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M15 6l-6 6 6 6"/></svg></button>' +
      '<button class="lightbox__btn lightbox__next" type="button" aria-label="Next"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6"/></svg></button>' +
      '<button class="lightbox__btn lightbox__close" type="button" aria-label="Close"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>';
    document.body.appendChild(lb);
    lb.querySelector(".lightbox__close").addEventListener("click", function () { lb.close(); });
    lb.querySelector(".lightbox__prev").addEventListener("click", function () { showItem(lbIndex - 1); });
    lb.querySelector(".lightbox__next").addEventListener("click", function () { showItem(lbIndex + 1); });
    lb.addEventListener("click", function (e) {
      // clicks on the dialog itself (not on the figure or the buttons) are "outside"
      if (e.target === lb || e.target.classList.contains("lightbox__media")) lb.close();
    });
    lb.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); showItem(lbIndex - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); showItem(lbIndex + 1); }
    });
    lb.addEventListener("close", function () {
      var v = lb.querySelector(".lightbox__media video");
      if (v) v.pause();
      lb.querySelector(".lightbox__media").replaceChildren();
      rootEl.classList.remove("has-lightbox");
      // Keyboard users get focus back on the tile of the item shown last.
      // Pointer users get no lingering focus ring: the dialog hands focus back to the tile it was
      // opened from, so drop it again.
      var current = lbItems[lbIndex] && lbItems[lbIndex].querySelector(".tile__open");
      var target = current || lbOpener;
      if (lbByKeyboard) {
        if (target && document.contains(target)) target.focus();
      } else if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
    });
    return lb;
  }

  function showItem(i) {
    var n = lbItems.length;
    if (!n) return;
    lbIndex = (i + n) % n;
    var src = mediaOf(lbItems[lbIndex]);
    var box = lb.querySelector(".lightbox__media");
    var old = box.querySelector("video");
    if (old) old.pause();
    box.replaceChildren();
    var el;
    if (src.tagName === "VIDEO") {
      el = document.createElement("video");
      el.muted = true;
      el.defaultMuted = true;
      el.loop = true;
      el.playsInline = true;
      el.setAttribute("muted", "");
      el.setAttribute("playsinline", "");
      el.preload = "auto";
      var source = src.querySelector("source");
      el.src = src.currentSrc || (source ? source.src : "");
      if (src.poster) el.poster = src.poster;
      el.width = src.videoWidth || 960;
      el.height = src.videoHeight || 408;
      el.setAttribute("aria-label", labelOf(src));
      if (!motionOk.matches) el.controls = true;
      box.appendChild(el);
      if (motionOk.matches) {
        var p = el.play();
        if (p && p.catch) p.catch(function () { el.controls = true; });
      }
    } else {
      el = document.createElement("img");
      el.src = src.currentSrc || src.src;
      el.alt = labelOf(src);
      el.width = src.naturalWidth || src.width;
      el.height = src.naturalHeight || src.height;
      el.decoding = "async";
      box.appendChild(el);
    }
    lb.querySelector(".lightbox__count").textContent = n > 1 ? (lbIndex + 1) + " / " + n : "";
    lb.querySelector(".lightbox__prev").hidden = n < 2;
    lb.querySelector(".lightbox__next").hidden = n < 2;
  }

  function openLightbox(tile, byKeyboard) {
    buildLightbox();
    lbByKeyboard = !!byKeyboard;
    var group = tile.parentNode;
    lbItems = Array.prototype.slice.call(group.children).filter(function (el) { return el.classList.contains("tile"); });
    lbOpener = tile.querySelector(".tile__open");
    rootEl.classList.add("has-lightbox");
    lb.showModal();
    showItem(lbItems.indexOf(tile));
    lb.querySelector(".lightbox__close").focus();
  }

  // ---- Auto loops: Roots stills are replaced by loops once the files exist ----
  // Checks data-loops in order (stops at the first missing file). Loop N replaces tile N;
  // the remaining tiles keep their stills, so the grid stays 2×2.
  document.querySelectorAll(".js-auto-loops[data-loops]").forEach(function (box) {
    var srcs = (box.dataset.loops || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    if (!srcs.length || !window.fetch || location.protocol === "file:") return;
    var found = [];

    function next(i) {
      if (i >= srcs.length) return done();
      fetch(srcs[i], { method: "HEAD", cache: "no-cache" })
        .then(function (r) {
          if (r.ok) { found.push(srcs[i]); next(i + 1); } else { done(); }
        })
        .catch(done);
    }

    function done() {
      if (!found.length) return;
      var label = box.dataset.loopLabel || "Gameplay loop";
      var slots = Array.prototype.slice.call(box.children);
      found.forEach(function (src, i) {
        var slot = slots[i];
        var still = slot ? (slot.matches("img") ? slot : slot.querySelector("img")) : null;
        var v = document.createElement("video");
        v.className = "loop js-loop";
        v.muted = true;
        v.defaultMuted = true;
        v.loop = true;
        v.playsInline = true;
        v.preload = "none";
        v.controls = true;
        v.width = 960;
        v.height = 408;
        v.setAttribute("muted", "");
        v.setAttribute("playsinline", "");
        v.setAttribute("aria-label", label + " " + (i + 1));
        if (still) v.poster = still.currentSrc || still.src;
        var s = document.createElement("source");
        s.src = src;
        s.type = "video/mp4";
        v.appendChild(s);

        if (still) {
          still.parentNode.replaceChild(v, still);
        } else {
          box.appendChild(v);
        }
        var tile = v.parentNode.classList.contains("tile") ? v.parentNode : (canDialog ? makeTile(v) : null);
        if (tile) {
          var b = tile.querySelector(".tile__open");
          if (b) b.setAttribute("aria-label", "View larger: " + labelOf(v));
        }
        registerLoop(v);
      });
    }

    next(0);
  });

  // ---- Expandable cards (services + "Also in the works") ----
  // Markup: [data-disc] > .disc__head (with the h3) + .disc__panel#id. Without JS the panels just show.
  // Here the h3 text is wrapped in a real <button data-disclosure> (aria-expanded / aria-controls);
  // its ::after covers the whole head, so the full header area toggles. Several may be open at once.
  // Open state: .is-open on the item, aria-expanded="true"; a closed panel is [hidden] (and inert
  // while it animates shut). Height + fade via the Web Animations API, none under reduced motion.
  // Every state change dispatches a bubbling "vb:disclosure" ({ open }) on the button (js/audio.js).
  // Items in a grid row that holds an open (or still animating) item get .is-row-open: they stop
  // stretching and keep the height they had while the row was closed (inline min-height), so
  // only the toggled card changes size, both on the way open and on the way shut.
  var DISC_OPEN_MS = 460, DISC_CLOSE_MS = 360;
  var DISC_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
  var discItems = [], discGrids = [];
  // The ring and the plus are one SVG, so the plus stays centred at any zoom or display scaling.
  var CUE_HTML = '<span class="disc__cue" aria-hidden="true">Details' +
    '<svg class="disc__icon" viewBox="0 0 20 20" width="20" height="20" focusable="false">' +
    '<circle class="disc__ring" cx="10" cy="10" r="9.5"/>' +
    '<path class="disc__bar" d="M6 10h8"/><path class="disc__bar disc__bar--v" d="M10 6v8"/>' +
    '</svg></span>';

  // row = same grid + same offsetTop (offsetTop ignores the reveal transform; reads first, then writes).
  // freeze: items that newly join an open row keep their current (closed-row) height.
  function syncDiscRows(freeze) {
    var rows = {};
    var keys = discItems.map(function (it) {
      var key = it.grid + ":" + it.el.offsetTop;
      if (it.open || it.busy) rows[key] = true;
      return key;
    });
    var heights = discItems.map(function (it, i) {
      return freeze && rows[keys[i]] && !it.el.classList.contains("is-row-open") ? it.el.offsetHeight : 0;
    });
    discItems.forEach(function (it, i) {
      var on = !!rows[keys[i]];
      if (!on) it.el.style.minHeight = "";
      else if (heights[i]) it.el.style.minHeight = heights[i] + "px";
      it.el.classList.toggle("is-row-open", on);
    });
  }

  function setDisc(it, open, animate) {
    if (it.open === open) return;
    var panel = it.panel;
    var from = null, fromOpacity = open ? 0 : 1;
    if (it.anim) {
      // toggled mid-animation: continue from where it is now
      from = panel.getBoundingClientRect().height;
      fromOpacity = parseFloat(window.getComputedStyle(panel).opacity) || 0;
      it.anim.cancel();
      it.anim = null;
    }
    var animated = !!animate && !reduceMotion.matches && typeof panel.animate === "function";
    it.open = open;
    it.busy = animated;
    // mark the row while its layout is still the old one (the heights are frozen from it)
    syncDiscRows(true);

    it.btn.setAttribute("aria-expanded", open ? "true" : "false");
    it.el.classList.toggle("is-open", open);
    if (open) {
      panel.hidden = false;
      panel.removeAttribute("inert");
    } else {
      panel.setAttribute("inert", "");
    }

    if (!animated) {
      panel.style.overflow = "";
      if (!open) { panel.hidden = true; syncDiscRows(true); }
      return;
    }
    var full = panel.getBoundingClientRect().height;
    if (from === null) from = open ? 0 : full;
    panel.style.overflow = "hidden";
    var anim = panel.animate([
      { height: from + "px", opacity: fromOpacity },
      { height: (open ? full : 0) + "px", opacity: open ? 1 : 0 }
    ], { duration: open ? DISC_OPEN_MS : DISC_CLOSE_MS, easing: DISC_EASE });
    it.anim = anim;
    anim.onfinish = function () {
      if (it.anim !== anim) return;
      it.anim = null;
      it.busy = false;
      panel.style.overflow = "";
      if (!it.open) panel.hidden = true;
      syncDiscRows(true); // a fully closed row goes back to equal, stretched heights
    };
  }

  document.querySelectorAll("[data-disc]").forEach(function (el) {
    var head = el.querySelector(".disc__head");
    var h = head && head.querySelector("h3");
    var panel = el.querySelector(".disc__panel");
    if (!h || !panel || !panel.id) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "disc__btn";
    btn.setAttribute("data-disclosure", "");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", panel.id);
    while (h.firstChild) btn.appendChild(h.firstChild);
    btn.insertAdjacentHTML("beforeend", CUE_HTML);
    h.appendChild(btn);
    panel.hidden = true;
    el.classList.add("is-disc");

    if (discGrids.indexOf(el.parentNode) === -1) discGrids.push(el.parentNode);
    var it = { el: el, btn: btn, panel: panel, open: false, busy: false, anim: null, grid: discGrids.indexOf(el.parentNode) };
    discItems.push(it);
    btn.addEventListener("click", function () {
      setDisc(it, !it.open, true);
      btn.dispatchEvent(new CustomEvent("vb:disclosure", { bubbles: true, detail: { open: it.open } }));
    });
  });

  if (discItems.length) {
    var discRaf = 0;
    window.addEventListener("resize", function () {
      if (discRaf) return;
      discRaf = window.requestAnimationFrame(function () {
        discRaf = 0;
        // the frozen heights belong to the old width: drop them and regroup the rows
        discItems.forEach(function (it) { it.el.style.minHeight = ""; });
        syncDiscRows(false);
      });
    });
  }

  // ---- Reveal on scroll (once; skipped under prefers-reduced-motion; visible without JS) ----
  if ("IntersectionObserver" in window && motionOk.matches) {
    var revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add("is-in");
        revealObs.unobserve(e.target);
      });
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.01 });
    rootEl.classList.add("reveal-on");
    document.querySelectorAll(".section-title, .feature, .more, .services > li, .timeline > li, .skills > div, .contact")
      .forEach(function (el) {
        el.classList.add("reveal");
        revealObs.observe(el);
      });
  }
})();

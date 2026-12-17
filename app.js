// Renders the site from data/videos.json. To add or reorder videos, edit that file only.
(async function () {
  // index.html loads this as app.js?v=…; the data file gets the same version, so
  // a cached old script never meets newer data (or the reverse).
  const VER = (document.currentScript && new URL(document.currentScript.src).searchParams.get("v")) || "";
  const EMBED = window.SITE_EMBED !== false; // the preview build turns inline playback off
  const data = window.SITE_DATA || (await fetch("data/videos.json" + (VER ? "?v=" + VER : "")).then((r) => r.json()));
  const pages = data.pages;
  // Videos marked "hidden": true in the data file (e.g. ones that went private) are left out everywhere,
  // including counts and Shuffle. Remove the flag to bring one back.
  const visible = (list) => list.filter((v) => !v.hidden);
  for (const p of pages) for (const s of p.sections || []) {
    if (s.items) s.items = visible(s.items);
    for (const ser of s.series || []) ser.items = visible(ser.items);
  }
  // A page's "featured" can be just { "vimeo": id } (or "youtube"): it then uses that video's entry from the page's sections.
  for (const p of pages) if (p.featured && !p.featured.title) {
    const id = p.featured.vimeo || p.featured.youtube;
    let hit = null;
    for (const s of p.sections || []) for (const list of [s.items || [], ...(s.series || []).map((x) => x.items)])
      hit = hit || list.find((v) => (v.vimeo || v.youtube) === id);
    p.featured = hit ? { ...hit, ...p.featured } : null;
  }
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter(Boolean));
    return n;
  };

  $("year").textContent = new Date().getFullYear();
  $("role").textContent = data.site.role;

  // Nav: site pages, plus extra links (e.g. MicroDramas) slotted after the first page
  const nav = $("nav");
  const navLinks = {};
  pages.forEach((p, i) => {
    if (p.nav === false) return; // still reachable by link and through Shuffle, just not in the menu
    const a = el("a", { href: "#" + p.id, text: p.label });
    navLinks[p.id] = a;
    nav.append(a);
    if (i === 0) for (const x of data.site.external || [])
      nav.append(/^https?:/.test(x.url)
        ? el("a", { href: x.url, class: "ext", target: "_blank", rel: "noopener", text: x.label })
        : el("a", { href: x.url, text: x.label }));
  });

  // Video helpers
  const watchUrl = (v) => v.youtube
    ? `https://www.youtube.com/watch?v=${v.youtube}${v.start ? "&t=" + v.start + "s" : ""}`
    : `https://vimeo.com/${v.vimeo}${v.hash ? "/" + v.hash : ""}`;
  // "loopPlay": true on a video makes it repeat in the viewer, sound on, until closed (not when it comes up in Shuffle).
  const embedUrl = (v, loop) => v.youtube
    ? `https://www.youtube-nocookie.com/embed/${v.youtube}?autoplay=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${v.start ? "&start=" + v.start : ""}${loop ? "&loop=1&playlist=" + v.youtube : ""}`
    : `https://player.vimeo.com/video/${v.vimeo}?autoplay=1${v.hash ? "&h=" + v.hash : ""}${loop ? "&loop=1" : ""}`;
  const thumbSrc = (t) => (t && t.includes("squarespace-cdn.com") ? t + "?format=750w" : t);

  function poster(title) { return el("div", { class: "poster", text: title }); }

  function card(v, kicker) {
    const thumb = el("div", { class: "thumb" });
    if (v.thumb) {
      const img = el("img", { src: thumbSrc(v.thumb), alt: "", loading: kicker ? "eager" : "lazy", decoding: "async" });
      img.addEventListener("error", () => img.replaceWith(poster(v.title)), { once: true });
      thumb.append(img);
    } else thumb.append(poster(v.title));
    const b = el("button", { class: "card", type: "button", "aria-label": "Play " + v.title },
      thumb, kicker ? el("span", { class: "kicker", text: kicker }) : null, el("span", { class: "title", text: v.title }));
    b.addEventListener("click", () => openViewer(v));
    if (v.frames && v.frames.length) hoverFrames(b, thumb, v.frames);
    return el("li", {}, b);
  }

  // Hover preview: while the mouse is over a card, flip through a few stills from the video, then
  // settle back on the thumbnail. Stills load only on first hover. Mouse/trackpad only; touch keeps the thumbnail.
  const canHover = matchMedia("(hover: hover) and (pointer: fine)");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  function hoverFrames(btn, thumb, frames) {
    let layer = null, timer = 0, i = -1;
    const show = () => {
      i = (i + 1) % frames.length;
      const next = new Image();
      next.onload = () => {
        if (!timer) return;
        layer.src = next.src;
        layer.classList.add("on");
      };
      next.src = frames[i];
    };
    btn.addEventListener("pointerenter", () => {
      if (!canHover.matches || calm.matches || timer) return;
      if (!layer) { layer = el("img", { class: "thumb-frame", alt: "", decoding: "async" }); thumb.append(layer); }
      i = -1;
      timer = setTimeout(function tick() { show(); timer = setTimeout(tick, 900); }, 350);
    });
    btn.addEventListener("pointerleave", () => {
      clearTimeout(timer); timer = 0;
      if (layer) layer.classList.remove("on");
    });
  }

  // ---------- Landing page: featured video + shuffled sketch wall ----------
  // The featured video sits top-left; beside it, the jump links and the Shuffle button;
  // the sketches start at the featured picture's midpoint and fill the rest in three sizes,
  // in a new random order (and random sizes) on every visit.
  const shuffled = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  let wallCleanup = null;

  function allVideos() {
    const out = [];
    for (const p of pages) {
      if (p.featured) out.push(p.featured);
      for (const v of p.carousel || []) out.push(v);
      for (const s of p.sections || []) {
        for (const v of s.items || []) out.push(v);
        for (const ser of s.series || []) for (const v of ser.items) out.push(v);
      }
    }
    // Videos that are in the shuffle (and linkable) without a spot on any page.
    for (const v of data.site.shuffleExtras || []) out.push(v);
    const seen = new Set();
    return out.filter((v) => { const k = v.youtube || v.vimeo; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  function shufflePool() {
    const vids = allVideos().map((v) => ({ v }));
    const md = data.site.microdramas;
    const eps = [];
    if (md) for (const s of md.seasons) for (let n = 1; n <= s.episodes; n++) eps.push({ href: `${md.href}#${s.key}-${n}`, title: `${md.title} · ${s.key.toUpperCase()} Ep ${n}` });
    return vids.concat(eps);
  }
  function playRandom() {
    const pool = shufflePool();
    let recent = [];
    try { recent = JSON.parse(sessionStorage.getItem("recentShuffle") || "[]"); } catch (e) {}
    const key = (x) => x.href || x.v.youtube || x.v.vimeo;
    const fresh = pool.filter((x) => !recent.includes(key(x)));
    const pick = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))];
    try { sessionStorage.setItem("recentShuffle", JSON.stringify([key(pick), ...recent].slice(0, 20))); } catch (e) {}
    if (pick.href) location.href = pick.href; else openViewer(pick.v, { shuffle: true });
  }

  // Wall motion, shared by the home page and the shuffled walls on other pages: tiles are dealt in
  // as they scroll into view, and the "Shuffle again" button glides them to a new order and new sizes.
  function wallMotion(grid, items, fit, reshuffleBtn) {
    // Tiles start hidden and are dealt onto the wall as they scroll into view.
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rand = (a, b) => a + Math.random() * (b - a);
    const settle = "cubic-bezier(.22, 1.18, .36, 1)"; // a soft overshoot, like a card landing on a table
    let io = null;
    if (!calm && "IntersectionObserver" in window && items[0] && items[0].animate) {
      for (const li of items) li.classList.add("w-pending");
      let queue = [], timer = 0;
      const deal = () => {
        // Deal the tiles that just came into view top-to-bottom, left-to-right, a beat apart.
        queue.sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return (ra.top - rb.top) || (ra.left - rb.left); });
        queue.forEach((li, i) => {
          const ang = rand(0, Math.PI * 2), dist = rand(26, 64);
          li.classList.remove("w-pending");
          li.animate([
            { opacity: 0, transform: `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist + 18}px) rotate(${rand(-4, 4)}deg) scale(.93)` },
            { opacity: 1, transform: "none" },
          ], { duration: rand(620, 860), delay: Math.min(i, 14) * 55 + rand(0, 40), easing: settle, fill: "backwards" });
        });
        queue = [];
      };
      io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target); }
        if (queue.length) { clearTimeout(timer); timer = setTimeout(deal, 30); }
      }, { rootMargin: "0px 0px -6% 0px" });
      requestAnimationFrame(() => requestAnimationFrame(() => items.forEach((li) => io.observe(li))));
    }

    reshuffleBtn.addEventListener("click", () => {
      if (io) { io.disconnect(); io = null; }
      const first = new Map(items.map((li) => [li, li.getBoundingClientRect()]));
      // New order and new sizes, then re-measure the masonry.
      const newSizes = shuffled(items.map((_, i) => ["s", "s", "m", "m", "l"][i % 5]));
      const order = shuffled(items.slice());
      order.forEach((li, i) => { li.classList.remove("w-pending"); li.className = li.className.replace(/\bw-(s|m|l)\b/, "w-" + newSizes[i]); });
      grid.append(...order);
      fit();
      reshuffleBtn.classList.remove("spin"); void reshuffleBtn.offsetWidth; reshuffleBtn.classList.add("spin");
      if (calm || !items[0].animate) return;
      const vh = innerHeight;
      for (const li of order) {
        const a = first.get(li), b = li.getBoundingClientRect();
        // Only tiles that are on screen before or after get the glide; the rest just land.
        if ((a.bottom < -80 || a.top > vh + 80) && (b.bottom < -80 || b.top > vh + 80)) continue;
        const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width, sy = a.height / b.height;
        const lift = rand(-26, -8), r = rand(-3, 3);
        li.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: "0 0", zIndex: 3 },
          { transform: `translate(${dx * .45}px, ${dy * .45 + lift}px) rotate(${r}deg) scale(${(sx + 1) / 2}, ${(sy + 1) / 2})`, transformOrigin: "0 0", offset: .45, zIndex: 3 },
          { transform: "none", transformOrigin: "0 0", zIndex: 3 },
        ], { duration: rand(700, 980), delay: rand(0, 140), easing: settle });
      }
    });
    return () => { if (io) io.disconnect(); };
  }

  // The strip above a shuffled wall: says the order is fresh each visit, with a button to deal it again.
  function shuffleNote() {
    const btn = el("button", { class: "reshuffle", type: "button" },
      el("span", { class: "rs-icon", "aria-hidden": "true", text: "↻" }), el("span", { text: "Shuffle again" }));
    const note = el("li", { class: "w-note" },
      el("span", { class: "wn-text", text: "Shuffled fresh for this visit" }), btn);
    return [note, btn];
  }

  function wallCard(v, size) {
    const li = card(v);
    li.className = "w-item w-" + size;
    return li;
  }

  // A featured video can carry a "loop": a Vimeo id of a short silent clip that plays on repeat over its picture
  // (Vimeo's background player: muted, no controls). The picture shows until the clip is running, clicks still
  // open the full video, and in a carousel the clip only plays while its slide is showing.
  function addLoop(card, id, startNow) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const thumb = card.querySelector(".thumb");
    const frame = el("iframe", { class: "loop-clip", title: "", tabindex: "-1", "aria-hidden": "true",
      allow: "autoplay; fullscreen; picture-in-picture", loading: "eager" });
    const send = (method) => { try { frame.contentWindow.postMessage(JSON.stringify({ method }), "https://player.vimeo.com"); } catch (e) {} };
    let wanted = startNow, ready = false;
    const onMsg = (e) => {
      if (e.source !== frame.contentWindow) return;
      let d = e.data; try { if (typeof d === "string") d = JSON.parse(d); } catch (x) { return; }
      if (!d) return;
      if (d.event === "ready") {
        ready = true;
        frame.contentWindow.postMessage(JSON.stringify({ method: "addEventListener", value: "play" }), "https://player.vimeo.com");
        frame.contentWindow.postMessage(JSON.stringify({ method: "addEventListener", value: "timeupdate" }), "https://player.vimeo.com");
        send(wanted ? "play" : "pause");
      }
      if (d.event === "play" || d.event === "timeupdate") thumb.classList.add("looping");
    };
    window.addEventListener("message", onMsg);
    frame.src = `https://player.vimeo.com/video/${id}?background=1&autoplay=${startNow ? 1 : 0}&loop=1&muted=1&autopause=0&dnt=1&api=1`;
    thumb.insertBefore(frame, thumb.querySelector(".big-play"));
    card._loop = (on) => { wanted = on; if (ready) send(on ? "play" : "pause"); };
    document.addEventListener("visibilitychange", () => { if (ready) send(document.hidden || !wanted ? "pause" : "play"); });
  }

  // Featured carousel: slides cross-fade with a slight drift; arrows, dots, swipe and the arrow keys move it,
  // and it advances on its own every few seconds until someone hovers, focuses or touches it.
  function featureCarousel(feat, box, slides) {
    let at = 0, timer = 0, paused = false;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dots = slides.map((_, i) => {
      const d = el("button", { class: "fc-dot", type: "button", "aria-label": `Featured video ${i + 1} of ${slides.length}` });
      d.addEventListener("click", () => { go(i); hold(); });
      return d;
    });
    const arrow = (dir, label) => {
      const a = el("button", { class: "fc-arrow fc-" + (dir < 0 ? "prev" : "next"), type: "button", "aria-label": label },
        el("span", { "aria-hidden": "true", text: dir < 0 ? "‹" : "›" }));
      a.addEventListener("click", () => { go(at + dir); hold(); });
      return a;
    };
    const bar = el("div", { class: "fc-bar" }, arrow(-1, "Previous featured video"), el("div", { class: "fc-dots" }, ...dots), arrow(1, "Next featured video"));
    feat.classList.add("has-carousel");
    feat.setAttribute("aria-roledescription", "carousel");
    // The controls sit in a layer the size of the picture, over whichever slide is showing.
    box.append(bar);
    function go(i, dir) {
      const n = slides.length, next = ((i % n) + n) % n;
      if (next === at && slides[at].classList.contains("on")) return;
      const from = slides[at], to = slides[next];
      const d = dir || (next > at || (at === n - 1 && next === 0) ? 1 : -1);
      from.classList.remove("on"); from.setAttribute("aria-hidden", "true"); from.tabIndex = -1;
      to.classList.add("on"); to.removeAttribute("aria-hidden"); to.tabIndex = 0;
      if (!calm && to.animate && from !== to) {
        to.animate([{ opacity: 0, transform: `translateX(${d * 28}px) scale(.985)` }, { opacity: 1, transform: "none" }],
          { duration: 700, easing: "cubic-bezier(.22, 1, .36, 1)" });
        from.animate([{ opacity: 1, transform: "none", visibility: "visible" }, { opacity: 0, transform: `translateX(${-d * 28}px) scale(.985)`, visibility: "visible" }],
          { duration: 600, easing: "cubic-bezier(.4, 0, .2, 1)" });
      }
      at = next;
      slides.forEach((sl, k) => sl._loop && sl._loop(k === at));
      dots.forEach((x, k) => x.setAttribute("aria-current", k === at ? "true" : "false"));
      restartBar();
    }
    // Progress shows on the active dot; the next slide comes when it fills.
    const DWELL = 7000;
    function restartBar() {
      clearTimeout(timer);
      dots.forEach((x) => x.classList.remove("run"));
      if (paused || calm) return;
      void dots[at].offsetWidth; dots[at].classList.add("run");
      dots[at].style.setProperty("--dwell", DWELL + "ms");
      timer = setTimeout(() => go(at + 1, 1), DWELL);
    }
    let holdT = 0;
    const hold = () => { paused = true; clearTimeout(timer); clearTimeout(holdT); dots.forEach((x) => x.classList.remove("run")); holdT = setTimeout(() => { paused = false; if (!feat.matches(":hover, :focus-within")) restartBar(); }, 12000); };
    feat.addEventListener("mouseenter", () => { paused = true; clearTimeout(timer); dots.forEach((x) => x.classList.remove("run")); });
    feat.addEventListener("mouseleave", () => { paused = false; clearTimeout(holdT); restartBar(); });
    feat.addEventListener("focusin", () => { paused = true; clearTimeout(timer); dots.forEach((x) => x.classList.remove("run")); });
    feat.addEventListener("focusout", (e) => { if (!feat.contains(e.relatedTarget)) { paused = false; restartBar(); } });
    feat.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") { go(at - 1, -1); e.preventDefault(); } else if (e.key === "ArrowRight") { go(at + 1, 1); e.preventDefault(); } });
    let x0 = null, y0 = 0;
    box.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    box.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) { go(at + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); hold(); }
    }, { passive: true });
    const onVis = () => { if (document.hidden) { clearTimeout(timer); } else if (!paused) restartBar(); };
    document.addEventListener("visibilitychange", onVis);
    slides.forEach((sl, i) => { if (i) { sl.setAttribute("aria-hidden", "true"); sl.tabIndex = -1; } });
    slides[0].classList.add("on");
    dots.forEach((x, k) => x.setAttribute("aria-current", k === 0 ? "true" : "false"));
    restartBar();
    return () => { clearTimeout(timer); clearTimeout(holdT); document.removeEventListener("visibilitychange", onVis); };
  }

  function renderWall(page, main) {
    if (wallCleanup) wallCleanup();
    const f = page.featured;
    const grid = el("ul", { class: "wall" });

    // Featured: one video, or a carousel when the page lists more under "carousel" (the "featured" one first).
    const feat = el("li", { class: "w-feature" });
    const slidesData = [f, ...(page.carousel || [])];
    const slides = slidesData.map((v, i) => {
      const b = el("button", { class: "card", type: "button", "aria-label": "Play " + v.title },
        el("div", { class: "thumb vig" }, el("img", { src: v.thumb, alt: "", decoding: "async", loading: i ? "lazy" : "eager" }), el("span", { class: "big-play", "aria-hidden": "true" })),
        el("span", { class: "kicker", text: v.kicker || "Featured" }),
        el("span", { class: "title", text: v.title }));
      b.addEventListener("click", () => openViewer(v));
      if (v.loop) addLoop(b, v.loop, i === 0);
      return b;
    });
    const fbox = el("div", { class: "f-slides" }, ...slides);
    feat.append(fbox);
    const carouselDone = slides.length > 1 ? featureCarousel(feat, fbox, slides) : () => {};

    const nav = el("li", { class: "w-jump" });
    const jl = el("nav", { "aria-label": "More to watch" },
      ...(page.jump || []).map((j) => el("a", { href: j.href },
        el("span", { class: "j-label", text: j.label }), el("span", { class: "j-note", text: j.note + " →" }))));
    const sh = el("button", { class: "shuffle", type: "button", "aria-label": "Surprise me: play a random video from the site" },
      );
    // Ribbon banner drawn behind the label: two notched tails folded behind, then the arched band on top, with the label set along the band's curve.
    sh.insertAdjacentHTML("afterbegin", `<svg class="ribbon" viewBox="0 0 240 92" aria-hidden="true">
      <path class="rb-tail" d="M40 38 L0 38 L13 57 L0 76 L40 76 Z"/>
      <path class="rb-fold" d="M22 64 L40 76 L40 64 Z"/>
      <path class="rb-tail" d="M200 38 L240 38 L227 57 L240 76 L200 76 Z"/>
      <path class="rb-fold" d="M218 64 L200 76 L200 64 Z"/>
      <path class="rb-band" d="M22 20 Q120 30 218 20 L218 64 Q120 74 22 64 Z"/>
      <path id="rb-arc" d="M22 51 Q120 61 218 51" fill="none"/>
      <text class="rb-text"><textPath href="#rb-arc" startOffset="50%" text-anchor="middle">Surprise Me!</textPath></text>
    </svg>`);
    sh.addEventListener("click", playRandom);
    const jumpInner = el("div", { class: "jump-inner" },
      el("div", { class: "sh-wrap" }, sh, el("p", { class: "j-count", text: `Any of ${shufflePool().length} videos` })), jl);
    nav.append(jumpInner);

    const sizes = shuffled(page.sections[0].items.map((_, i) => ["s", "s", "m", "m", "l"][i % 5]));
    const items = shuffled(page.sections[0].items).map((v, i) => wallCard(v, sizes[i]));
    // A note at the top of the wall says the order is fresh each visit, with a button to deal it again.
    const [note, reshuffleBtn] = shuffleNote();
    grid.append(feat, nav, note, ...items);
    main.append(el("section", { class: "wall-wrap" }, grid));

    // Size each tile's row span from its real height so titles never collide (masonry on an 8px row grid).
    const fit = () => {
      const cs = getComputedStyle(grid);
      const row = parseFloat(cs.gridAutoRows) || 8, gap = parseFloat(cs.rowGap) || 0;
      const span = (h) => Math.max(1, Math.ceil((h + gap) / (row + gap)));
      const wide = grid.classList.toggle("is-wide", parseInt(cs.getPropertyValue("--cols")) >= 8);
      const fCard = fbox, fThumb = fbox.querySelector(".thumb");
      const fSpan = span(fCard.offsetHeight + (wide ? 48 : 28));
      feat.style.gridRowEnd = "span " + fSpan;
      // Wide: the links column runs the full height of the featured video (contents centered on its picture), so the wall starts below both.
      nav.style.gridRowEnd = "span " + (wide ? Math.max(fSpan, span(jumpInner.offsetHeight + 16)) : span(jumpInner.offsetHeight + 32));
      nav.style.setProperty("--pic-h", fThumb.offsetHeight + "px");
      note.style.gridRowEnd = "span " + span(note.offsetHeight + 30);
      for (const li of items) li.style.gridRowEnd = "span " + span(li.firstElementChild.offsetHeight + 20);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(grid);
    ro.observe(note);
    requestAnimationFrame(fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);

    const motionDone = wallMotion(grid, items, fit, reshuffleBtn);

    const bg = backdrop();
    wallCleanup = () => { ro.disconnect(); motionDone(); carouselDone(); bg(); wallCleanup = null; };
  }

  // A plain section laid out as a sketch wall: three sizes, new random order every visit,
  // tile heights measured so titles never collide. Returns the section and a cleanup function.
  function plainWall(s) {
    const grid = el("ul", { class: "wall" });
    const vids = shuffled(s.items);
    const sizes = shuffled(vids.map((_, i) => ["s", "s", "m", "m", "l"][i % 5]));
    const items = vids.map((v, i) => wallCard(v, sizes[i]));
    const [note, reshuffleBtn] = shuffleNote();
    grid.append(note, ...items);
    const n = s.items.length;
    const sec = el("section", { class: "section wall-section" },
      el("div", { class: "section-head" },
        el("h2", { text: s.title }),
        el("span", { class: "count", text: `${String(n).padStart(2, "0")} ${n === 1 ? "video" : "videos"}` })),
      s.intro ? el("p", { class: "intro", text: s.intro }) : null,
      grid);
    const fit = () => {
      const cs = getComputedStyle(grid);
      const row = parseFloat(cs.gridAutoRows) || 8, gap = parseFloat(cs.rowGap) || 0;
      const span = (h) => Math.max(1, Math.ceil((h + gap) / (row + gap)));
      note.style.gridRowEnd = "span " + span(note.offsetHeight + 30);
      for (const li of items) li.style.gridRowEnd = "span " + span(li.firstElementChild.offsetHeight + 20);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(grid);
    requestAnimationFrame(fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    ro.observe(note);
    const motionDone = wallMotion(grid, items, fit, reshuffleBtn);
    return [sec, () => { ro.disconnect(); motionDone(); }];
  }

  // Featured video at the top of a regular page (Music). When it comes from a cover-flow series
  // (Cover Room), the series, track and show intro are shown with it.
  function seriesOf(v) {
    const k = v.vimeo || v.youtube;
    for (const p of pages) for (const s of p.sections || []) for (const ser of s.series || []) {
      const i = ser.items.findIndex((x) => (x.vimeo || x.youtube) === k);
      if (i >= 0) return { show: s, ser, i };
    }
    return null;
  }
  function pageFeature(page) {
    const f = page.featured, where = seriesOf(f);
    const play = () => openViewer(f);
    const pic = el("button", { class: "card pf-card", type: "button", "aria-label": "Play " + f.title },
      el("div", { class: "thumb" }, el("img", { src: thumbSrc(f.thumb), alt: "", decoding: "async" }),
        where ? el("span", { class: "pf-badge", text: where.show.title }) : null,
        el("span", { class: "big-play", "aria-hidden": "true" })));
    pic.addEventListener("click", play);
    const btn = el("button", { class: "flow-play", type: "button" }, "Play");
    btn.addEventListener("click", play);
    const text = el("div", { class: "pf-text" },
      el("p", { class: "pf-kicker", text: where
        ? [`Featured`, where.show.title, `${where.ser.title}, Track ${String(where.i + 1).padStart(2, "0")}`].map((t) => t.replace(/ /g, "\u00a0")).join(" · ")
        : (f.kicker || "Featured") }),
      el("h2", { class: "pf-artist", text: f.artist || f.title }),
      f.song ? el("p", { class: "pf-song" }, f.song, f.coverOf ? el("span", { text: ` · ${f.coverOf} cover` }) : null) : null,
      where && where.show.intro ? el("p", { class: "pf-intro", text: where.show.intro }) : null,
      el("div", { class: "pf-actions" }, btn,
        where ? el("a", { class: "pf-more", href: "#coverroom", text: `All ${where.show.title} videos →` }) : null));
    return el("section", { class: "section pf" }, pic, text);
  }

  // Cover Room on its own page: the title and intro once, then each series in its own cover flow.
  function renderCoverRoom(main) {
    let src = null;
    for (const p of pages) for (const s of p.sections || []) if (s.layout === "coverflow") src = src || s;
    if (!src) return;
    main.append(el("section", { class: "section cr-head" },
      el("div", { class: "section-head" }, el("h2", { text: src.title })),
      src.intro ? el("p", { class: "intro", text: src.intro }) : null));
    for (const ser of src.series) main.append(coverflow({ title: ser.title, series: [ser], bare: true }));
  }

  // Background drawing behind the landing page: straight lines, right-angle elbows and arrowheads
  // on an 8px grid, like blocking marks on a studio floor plan. It drifts slightly slower than the scroll.
  const BACKDROP = "contour";
  function backdrop() {
    const H = 8000, W = 1600;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "backdrop");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMin slice");
    const snap = (v) => Math.round(v / 8) * 8, r = Math.random;
    let solid = "", dashed = "", heads = "", marks = "", tally = "";
    const count = Math.round(H / 70);
    // Backdrop style: "grid" (right angles), "flow" (S-curves), "arcs" (compass arcs), "contour" (wavy line bundles).
    // Try one with ?bd=flow on any page.
    const style = new URLSearchParams(location.search).get("bd") || BACKDROP;
    const f = (n) => n.toFixed(1);
    const dot = (x, y, rad = 2.2) => `M${f(x - rad)} ${f(y)} a${rad} ${rad} 0 1 0 ${2 * rad} 0 a${rad} ${rad} 0 1 0 ${-2 * rad} 0 `;
    const head = (x, y, a) => { const hp = (t) => `${f(x - 8 * Math.cos(a + t))} ${f(y - 8 * Math.sin(a + t))}`; return `M${hp(0.55)} L${f(x)} ${f(y)} L${hp(-0.55)} `; };
    if (style === "flow") {
      for (let i = 0; i < count * 1.5; i++) {
        let x = r() * W, y = 200 + r() * (H - 300), d = `M${f(x)} ${f(y)}`;
        const ox = x, oy = y;
        let ang = r() * Math.PI * 2, cx2 = 0, cy2 = 0;
        for (let k = 0, n = 1 + Math.floor(r() * 3); k < n; k++) {
          const len = 70 + r() * 170, bend = (r() - 0.5) * 2.4;
          const c1x = x + Math.cos(ang) * len * 0.4, c1y = y + Math.sin(ang) * len * 0.4;
          ang += bend;
          const nx = x + Math.cos(ang - bend / 2) * len, ny = y + Math.sin(ang - bend / 2) * len;
          cx2 = nx - Math.cos(ang) * len * 0.4; cy2 = ny - Math.sin(ang) * len * 0.4;
          d += ` C${f(c1x)} ${f(c1y)} ${f(cx2)} ${f(cy2)} ${f(nx)} ${f(ny)}`; x = nx; y = ny;
        }
        if (r() < 0.3) dashed += d + " "; else solid += d + " ";
        if (r() < 0.6) heads += head(x, y, Math.atan2(y - cy2, x - cx2));
        if (i % 17 === 3) tally += dot(ox, oy); else marks += dot(ox, oy, 1.8);
      }
    } else if (style === "arcs") {
      for (let i = 0; i < count * 0.7; i++) {
        const cx = r() * W, cy = 200 + r() * (H - 300), rad = 30 + r() * 220;
        const a0 = r() * Math.PI * 2, sweep = (0.4 + r() * 2.4) * (r() < 0.5 ? -1 : 1), a1 = a0 + sweep;
        const pt = (a, rr = rad) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
        const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
        const arc = (rr) => { const [p, q] = pt(a0, rr), [u, v] = pt(a1, rr); return `M${f(p)} ${f(q)} A${f(rr)} ${f(rr)} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${sweep > 0 ? 1 : 0} ${f(u)} ${f(v)} `; };
        if (r() < 0.3) dashed += arc(rad); else solid += arc(rad);
        if (r() < 0.35) solid += arc(rad + 10);
        if (r() < 0.55) heads += head(x1, y1, a1 + (sweep > 0 ? Math.PI / 2 : -Math.PI / 2));
        if (r() < 0.25) marks += dot(cx, cy, 1.5);
        if (i % 13 === 3) tally += dot(x0, y0); else marks += dot(x0, y0, 1.8);
      }
    } else if (style === "contour") {
      for (let i = 0; i < count * 0.5; i++) {
        const x0 = r() * W - 150, y0 = 200 + r() * (H - 300), len = 220 + r() * 420;
        const amp = 10 + r() * 30, wl = 120 + r() * 160, ph = r() * 6, tilt = (r() - 0.5) * 0.5;
        const lines = 2 + Math.floor(r() * 3), gap = 9 + r() * 6;
        for (let l = 0; l < lines; l++) {
          let d = "";
          for (let t = 0; t <= len; t += 12) {
            const x = x0 + t, y = y0 + l * gap + Math.sin(t / wl * Math.PI * 2 + ph + l * 0.15) * amp * (1 - l * 0.12) + t * tilt;
            d += (t ? " L" : "M") + f(x) + " " + f(y);
          }
          if (l === lines - 1 && r() < 0.4) dashed += d + " "; else solid += d + " ";
        }
        if (i % 7 === 3) tally += dot(x0, y0 - 14); else marks += dot(x0 + len, y0 + len * tilt - 14, 1.8);
      }
    } else {
      for (let i = 0; i < count; i++) {
        let x = snap(r() * W), y = snap(200 + r() * (H - 300)), d = `M${x} ${y}`;
        const ox = x, oy = y;
        let horiz = r() < 0.5, dx = 0, dy = 0;
        for (let k = 0, n = 1 + Math.floor(r() * 3); k < n; k++) {
          const len = snap(48 + r() * 220) * (r() < 0.5 ? -1 : 1);
          dx = horiz ? len : 0; dy = horiz ? 0 : len;
          x = Math.max(8, Math.min(W - 8, x + dx)); y = Math.max(8, Math.min(H - 8, y + dy));
          d += ` L${x} ${y}`; horiz = !horiz;
        }
        if (r() < 0.3) dashed += d + " "; else solid += d + " ";
        const a = Math.atan2(Math.sign(dy), Math.sign(dx));
        const hp = (t) => `${(x - 8 * Math.cos(a + t)).toFixed(1)} ${(y - 8 * Math.sin(a + t)).toFixed(1)}`;
        if (r() < 0.75) heads += `M${hp(0.55)} L${x} ${y} L${hp(-0.55)} `;
        const sq = `M${ox - 2} ${oy - 2} h4 v4 h-4 z `;
        if (i % 17 === 3) tally += sq; else marks += sq;
      }
      for (let i = 0; i < count * 0.6; i++) {
        const x = snap(r() * W), y = snap(r() * H);
        solid += `M${x - 4} ${y} h8 M${x} ${y - 4} v8 `;
      }
    }
    const path = (cls, d) => { const p = document.createElementNS(NS, "path"); p.setAttribute("class", cls); p.setAttribute("d", d); svg.append(p); };
    path("bd-solid", solid); path("bd-dashed", dashed); path("bd-heads", heads); path("bd-marks", marks); path("bd-tally", tally);
    svg.style.height = H + "px";
    document.body.prepend(svg);

    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    const move = () => { raf = 0; svg.style.transform = still.matches ? "" : `translate3d(0, ${(-window.scrollY * 0.88).toFixed(1)}px, 0)`; };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(move); };
    window.addEventListener("scroll", onScroll, { passive: true });
    move();
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); svg.remove(); };
  }

  // Cover flow (Cover Room): series switch, tilted 16:9 covers, now-playing details.
  // Click a side cover, use the arrows, swipe, or press ←/→ to move; click the centre cover or Play to watch.
  const flowState = {};
  function coverflow(s) {
    const st = flowState[s.title] || (flowState[s.title] = { series: 0, idx: null });
    const sec = el("section", { class: "section flow" });
    const pills = el("div", { class: "pills", role: "tablist", "aria-label": s.title + " series" });
    const stage = el("div", { class: "flow-stage", tabindex: "0", "aria-roledescription": "carousel", "aria-label": s.title });
    const prev = el("button", { class: "flow-arrow prev", type: "button", "aria-label": "Previous video" });
    const next = el("button", { class: "flow-arrow next", type: "button", "aria-label": "Next video" });
    const now = el("div", { class: "flow-now", "aria-live": "polite" });
    sec.append(
      el("div", { class: "section-head centered" }, el("h2", { text: s.title }),
        s.bare ? el("span", { class: "count", text: `${String(s.series[0].items.length).padStart(2, "0")} covers` }) : null),
      ...(s.intro ? [el("p", { class: "intro centered", text: s.intro })] : []),
      pills, stage, now);
    if (s.series.length < 2) pills.hidden = true;
    let covers = [];

    function items() { return s.series[st.series].items; }
    function build() {
      const list = items();
      if (st.idx == null || st.idx >= list.length) st.idx = Math.floor((list.length - 1) / 2);
      pills.replaceChildren(...s.series.map((ser, j) => {
        const b = el("button", { class: "pill", type: "button", role: "tab", "aria-selected": String(j === st.series) },
          ser.title, el("span", { class: "count", text: String(ser.items.length).padStart(2, "0") }));
        b.addEventListener("click", () => { if (j !== st.series) { st.series = j; st.idx = null; build(); } });
        return b;
      }));
      covers = list.map((v, i) => {
        const b = el("button", { class: "cover", type: "button", "aria-label": `${v.artist}: ${v.song}` });
        if (v.thumb) b.append(el("img", { src: thumbSrc(v.thumb), alt: "", decoding: "async", draggable: "false" }));
        else b.append(poster(v.title));
        b.addEventListener("click", () => { if (swiped) return; i === st.idx ? openViewer(v) : go(i); });
        return b;
      });
      stage.replaceChildren(...covers, prev, next);
      layout();
    }
    function go(i) { st.idx = Math.max(0, Math.min(i, items().length - 1)); layout(); }
    function layout() {
      const list = items(), w = stage.clientWidth || 1000;
      const W = Math.min(480, w * 0.7), k = W / 480;
      stage.style.setProperty("--cw", W + "px");
      covers.forEach((c, i) => {
        const d = i - st.idx, a = Math.abs(d), sg = Math.sign(d);
        const x = d === 0 ? 0 : sg * (300 + (a - 1) * 104) * k;
        c.style.transform = `translateX(${x}px) translateZ(${d === 0 ? 120 * k : -120 * k}px) rotateY(${d === 0 ? 0 : -sg * 58}deg)`;
        c.style.zIndex = 40 - a;
        c.classList.toggle("is-center", d === 0);
        c.classList.toggle("is-left", d < 0);
        c.classList.toggle("is-hidden", a > 4);
        c.tabIndex = d === 0 ? 0 : -1;
      });
      prev.disabled = st.idx === 0;
      next.disabled = st.idx === list.length - 1;
      const v = list[st.idx];
      const play = el("button", { class: "flow-play", type: "button" }, "Play");
      play.addEventListener("click", () => openViewer(v));
      now.replaceChildren(
        el("p", { class: "flow-kicker", text: `${s.series[st.series].title} · Track ${String(st.idx + 1).padStart(2, "0")}` }),
        el("p", { class: "flow-artist", text: v.artist }),
        el("p", { class: "flow-song" }, v.song, v.coverOf ? el("span", { text: ` · ${v.coverOf} cover` }) : null),
        play);
    }
    prev.addEventListener("click", () => go(st.idx - 1));
    next.addEventListener("click", () => go(st.idx + 1));
    stage.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { go(st.idx - 1); e.preventDefault(); }
      if (e.key === "ArrowRight") { go(st.idx + 1); e.preventDefault(); }
    });
    let x0 = null, swiped = false;
    stage.addEventListener("pointerdown", (e) => { x0 = e.clientX; swiped = false; });
    stage.addEventListener("pointercancel", () => { x0 = null; });
    stage.addEventListener("dragstart", (e) => e.preventDefault());
    stage.addEventListener("pointerup", (e) => {
      if (x0 == null) return;
      const dx = e.clientX - x0; x0 = null;
      if (Math.abs(dx) > 40) { swiped = true; go(st.idx + (dx < 0 ? 1 : -1)); }
    });
    new ResizeObserver(() => layout()).observe(stage);
    build();
    return sec;
  }

  // Tabbed layout (Other Videos): one tab per section, first video featured large
  const tabState = {};
  function renderTabs(page, main) {
    const i = Math.min(tabState[page.id] || 0, page.sections.length - 1);
    const s = page.sections[i];
    const tabs = el("div", { class: "tabs", role: "tablist", "aria-label": page.label },
      ...page.sections.map((sec, j) => {
        const n = sec.items.length;
        const b = el("button", { class: "tab", type: "button", role: "tab", "aria-selected": String(j === i) },
          sec.title, el("span", { class: "count", text: String(n).padStart(2, "0") }));
        b.addEventListener("click", () => { tabState[page.id] = j; render(page.id); });
        return b;
      }));
    const [first, ...others] = s.items;
    const side = others.slice(0, 2), rest = others.slice(2);
    main.append(tabs, el("div", { class: "feature-row", role: "tabpanel" },
      el("ul", { class: "feature" }, card(first, "Featured · " + s.title)),
      el("ul", { class: "feature-side" }, ...side.map((v) => card(v)))));
    if (rest.length) main.append(el("section", { class: "rest" }, el("ul", { class: "grid" }, ...rest.map((v) => card(v)))));
  }

  function render(id) {
    const page = pages.find((p) => p.id === id) || pages[0];
    for (const [k, a] of Object.entries(navLinks))
      k === (page.navAs || page.id) ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    document.title = page === pages[0] ? data.site.name : `${page.label} · ${data.site.name}`;
    const main = $("main");
    if (wallCleanup) wallCleanup();
    main.replaceChildren();

    if (page.layout === "tabs") { renderTabs(page, main); return; }
    if (page.layout === "wall") { renderWall(page, main); return; }
    if (page.about) {
      const links = el("p", { class: "about-links" },
        ...page.about.links.map((l) => el("a", { href: l.url, target: "_blank", rel: "noopener", text: l.label })));
      // Paragraphs may hold [text](url) links and ***show titles*** (bold italic);
      // everything else stays plain text.
      const styled = (t) => {
        const out = [];
        let last = 0;
        for (const m of t.matchAll(/\*\*\*(.+?)\*\*\*/g)) {
          out.push(t.slice(last, m.index), el("strong", {}, el("em", { text: m[1] })));
          last = m.index + m[0].length;
        }
        out.push(t.slice(last));
        return out.filter((x) => x !== "");
      };
      const para = (t) => {
        const p = el("p");
        let last = 0;
        for (const m of t.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
          const a = el("a", { href: m[2], target: "_blank", rel: "noopener" }, ...styled(m[1]));
          // A link to one of the site's own videos plays in the site's viewer.
          const id = (m[2].match(/vimeo\.com\/(\d+)/) || m[2].match(/(?:youtu\.be\/|[?&]v=)([\w-]{11})/) || [])[1];
          const v = id && allVideos().find((x) => x.vimeo === id || x.youtube === id);
          if (v) a.addEventListener("click", (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let "open in new tab" work
            e.preventDefault();
            openViewer(v);
          });
          p.append(...styled(t.slice(last, m.index)), a);
          last = m.index + m[0].length;
        }
        p.append(...styled(t.slice(last)));
        return p;
      };
      const text = el("div", { class: "about-text" }, ...page.about.paragraphs.map(para), links);
      const ph = page.about.photo;
      main.append(ph
        ? el("section", { class: "about about-split" }, text,
            el("figure", { class: "about-photo" }, el("img", { src: ph.src, alt: ph.alt || "", decoding: "async" })))
        : el("section", { class: "about" }, text));
      return;
    }
    if (page.layout === "coverroom") { renderCoverRoom(main); return; }
    const cleanups = [];
    if (page.featured) main.append(pageFeature(page));
    const featShow = page.featured && seriesOf(page.featured);
    for (const s of page.sections) {
      // The featured block already carries the show's intro, so it isn't repeated right below it.
      if (s.layout === "coverflow") { main.append(coverflow(featShow && featShow.show === s ? { ...s, intro: null } : s)); continue; }
      if (s.layout === "wall") { const [sec, done] = plainWall(s); main.append(sec); cleanups.push(done); continue; }
      const n = s.items.length;
      main.append(el("section", { class: "section" },
        el("div", { class: "section-head" },
          el("h2", { text: s.title }),
          el("span", { class: "count", text: `${String(n).padStart(2, "0")} ${n === 1 ? "video" : "videos"}` })),
        s.intro ? el("p", { class: "intro", text: s.intro }) : null,
        el("ul", { class: "grid" }, ...(s.shuffle ? shuffled(s.items) : s.items).map((v) => card(v)))));
    }
    if (cleanups.length) {
      cleanups.push(backdrop());
      wallCleanup = () => { cleanups.forEach((f) => f()); wallCleanup = null; };
    }
  }

  // Viewer
  const dlg = $("viewer");
  let lastFocus = null;
  // What Chris did on each video, for the Shuffle player: taken from the Other Videos sections
  // (Directing / Editing / Color), or a video's own "roles" list in the data file; otherwise "Director".
  const ROLE = { Directing: "Director", Editing: "Editor", Color: "Colorist" };
  const roleMap = new Map();
  for (const p of pages) for (const s of p.sections || []) if (ROLE[s.title])
    for (const v of s.items || []) {
      const k = v.youtube || v.vimeo;
      roleMap.set(k, [...new Set([...(roleMap.get(k) || []), ROLE[s.title]])]);
    }
  const rolesFor = (v) => v.roles || roleMap.get(v.youtube || v.vimeo) || ["Director"];

  // Up next: when a video ends, the next one from the same section (or, in Shuffle, a random one)
  // starts after a short countdown. Visitors can play it right away or cancel.
  const vkey = (v) => v.youtube || v.vimeo;
  const queues = new Map(); // video -> the list it sits in, in data order
  for (const p of pages) {
    for (const s of p.sections || [])
      for (const list of [s.items, ...(s.series || []).map((x) => x.items)])
        if (list && list.length > 1) for (const v of list) if (!queues.has(vkey(v))) queues.set(vkey(v), list);
    const first = p.sections && p.sections[0] && p.sections[0].items;
    const lead = [p.featured, ...(p.carousel || [])].filter(Boolean);
    if (lead.length && first) for (const v of lead) if (!queues.has(vkey(v))) queues.set(vkey(v), [...lead, ...first]);
  }
  function nextAfter(v, opts) {
    if (opts.shuffle) {
      const pool = allVideos().filter((x) => !x.hidden && vkey(x) !== vkey(v));
      return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    }
    const list = queues.get(vkey(v));
    if (!list) return null;
    const i = list.findIndex((x) => vkey(x) === vkey(v));
    return list[(i + 1) % list.length];
  }
  const UPNEXT_SECONDS = 5;
  let current = null; // { v, opts, next, ended, timer }
  function cancelUpNext() {
    if (current && current.timer) { clearInterval(current.timer); current.timer = null; }
    const o = $("viewer-frame").querySelector(".upnext");
    if (o) o.remove();
  }
  function showUpNext() {
    if (!current || current.ended || !current.next) return;
    current.ended = true;
    const n = current.next, opts = current.opts;
    let left = UPNEXT_SECONDS;
    const count = el("span", { class: "un-count", text: String(left) });
    const play = el("button", { class: "un-play", type: "button" }, "Play now");
    const stop = el("button", { class: "un-cancel", type: "button" }, "Cancel");
    const bar = el("span", { class: "un-bar" });
    const o = el("div", { class: "upnext", role: "dialog", "aria-label": "Up next" },
      el("div", { class: "un-card" },
        n.thumb ? el("img", { class: "un-thumb", src: thumbSrc(n.thumb), alt: "" }) : null,
        el("div", { class: "un-body" },
          el("p", { class: "un-kicker" }, "Up next in ", count),
          el("p", { class: "un-title", text: n.title }),
          el("div", { class: "un-actions" }, play, stop))),
      el("span", { class: "un-track" }, bar));
    $("viewer-frame").append(o);
    requestAnimationFrame(() => { bar.style.transitionDuration = UPNEXT_SECONDS + "s"; bar.classList.add("go"); });
    play.addEventListener("click", () => openViewer(n, opts));
    stop.addEventListener("click", cancelUpNext);
    play.focus({ preventScroll: true });
    current.timer = setInterval(() => {
      left -= 1; count.textContent = String(left);
      if (left <= 0) openViewer(n, opts);
    }, 1000);
  }
  // The Vimeo and YouTube players post messages to the page; listen for "ended".
  window.addEventListener("message", (e) => {
    const f = $("viewer-frame").querySelector("iframe");
    if (!f || e.source !== f.contentWindow) return;
    let d = e.data;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { return; } }
    if (!d || typeof d !== "object") return;
    if (d.event === "ready" && /vimeo\.com$/.test(e.origin))
      f.contentWindow.postMessage(JSON.stringify({ method: "addEventListener", value: "ended" }), e.origin);
    // Vimeo confirms the "ended" listener but reports the end itself as "finish".
    if (d.event === "ended" || d.event === "finish" || (d.event === "onStateChange" && d.info === 0) ||
        (d.event === "infoDelivery" && d.info && d.info.playerState === 0)) showUpNext();
  });
  function listenYouTube(f) {
    f.addEventListener("load", () => {
      const t = f.contentWindow, o = "https://www.youtube-nocookie.com";
      t.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), o);
      t.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" }), o);
    });
  }

  function openViewer(v, opts = {}) {
    cancelUpNext();
    if (!dlg.open) lastFocus = document.activeElement;
    const looping = !!v.loopPlay && !opts.shuffle;
    current = { v, opts, next: looping ? null : nextAfter(v, opts), ended: false, timer: null };
    const roles = $("viewer-roles");
    const sr = seriesOf(v);
    roles.hidden = !opts.shuffle && !sr;
    roles.textContent = opts.shuffle ? ["Shuffle", ...["Director", "Editor", "Colorist"].filter((r) => rolesFor(v).includes(r))].join("  ·  ")
      : sr ? `${sr.show.title}  ·  ${sr.ser.title}` : "";
    const frame = $("viewer-frame");
    if (EMBED) {
      const f = el("iframe", {
        src: embedUrl(v, looping), title: v.title,
        allow: "autoplay; fullscreen; picture-in-picture; encrypted-media", allowfullscreen: "",
      });
      if (v.youtube) listenYouTube(f);
      frame.replaceChildren(f);
    } else {
      frame.replaceChildren(v.thumb ? el("img", { src: thumbSrc(v.thumb), alt: "" }) : poster(v.title));
    }
    $("viewer-title").textContent = v.title;
    $("viewer-desc").textContent = v.description || "";
    const link = $("viewer-link");
    link.href = watchUrl(v);
    link.textContent = `Watch on ${v.youtube ? "YouTube" : "Vimeo"} ↗`;
    const nx = $("viewer-next");
    nx.hidden = !current.next;
    if (current.next) nx.replaceChildren(el("span", { class: "vn-label", text: opts.shuffle ? "Shuffle again" : "Next" }),
      el("span", { class: "vn-title", text: opts.shuffle ? "" : current.next.title }), el("span", { "aria-hidden": "true", text: " →" }));
    if (!dlg.open) dlg.showModal();
  }
  $("viewer-next").addEventListener("click", () => { if (current && current.next) openViewer(current.next, current.opts); });
  function closeViewer() { if (dlg.open) dlg.close(); }
  dlg.addEventListener("close", () => { cancelUpNext(); current = null; $("viewer-frame").replaceChildren(); lastFocus && lastFocus.focus(); });
  $("viewer-close").addEventListener("click", closeViewer);
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.classList.contains("viewer-inner")) closeViewer(); });


  // ---------- Search: #search, with the query kept in the address (#search=ghostbusters) ----------
  // Matches every word typed (any order, start of a word) against titles, descriptions, artists,
  // songs, the page and section a video sits in, and Chris's role on it. Title hits rank first.
  const fold = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  let searchIndex = null;
  function buildIndex() {
    const byKey = new Map();
    const add = (v, where) => {
      const k = vkey(v);
      if (!k || v.hidden) return;
      let e = byKey.get(k);
      if (!e) byKey.set(k, e = { v, where: [], extra: [] });
      if (where && !e.where.includes(where)) e.where.push(where);
    };
    for (const p of pages) {
      if (p.featured) add(p.featured, p.label);
      for (const v of p.carousel || []) add(v, p.label + " · Featured");
      for (const s of p.sections || []) {
        const where = s.title && s.title !== p.label ? `${p.label} · ${s.title}` : p.label;
        for (const v of s.items || []) add(v, where);
        for (const ser of s.series || []) for (const v of ser.items) add(v, `${s.title} · ${ser.title}`);
      }
    }
    for (const v of data.site.shuffleExtras || []) add(v, "");
    return [...byKey.values()].map((e) => {
      const v = e.v;
      e.title = fold(v.title);
      e.text = fold([v.title, v.description, v.artist, v.song, v.coverOf, ...e.where, ...rolesFor(v)].join(" "));
      return e;
    });
  }
  function runSearch(q) {
    const words = fold(q).split(" ").filter(Boolean);
    if (!words.length) return { list: [], md: null };
    searchIndex = searchIndex || buildIndex();
    const hit = (txt, w) => (" " + txt).includes(" " + w);
    const out = [];
    for (const e of searchIndex) {
      if (!words.every((w) => hit(e.text, w))) continue;
      const score = words.filter((w) => hit(e.title, w)).length * 2 + (e.title.startsWith(words[0]) ? 1 : 0);
      out.push({ e, score });
    }
    // MicroDramas lives on its own page; a search for it links there.
    const md = data.site.microdramas;
    const mdHit = md && words.every((w) => hit(fold(md.title + " microdramas micro dramas vertical soap opera billionaire"), w));
    return { list: out.sort((a, b) => b.score - a.score).map((x) => x.e), md: mdHit ? md : null };
  }
  const searchQuery = () => {
    const m = location.hash.match(/^#search(?:=(.*))?$/);
    return m ? decodeURIComponent((m[1] || "").replace(/\+/g, " ")) : null;
  };
  function renderSearch(main, q) {
    document.title = `Search · ${data.site.name}`;
    for (const a of Object.values(navLinks)) a.removeAttribute("aria-current");
    const input = el("input", { class: "search-input", type: "search", placeholder: "Search videos, guests, songs…",
      "aria-label": "Search the site", autocomplete: "off", spellcheck: "false", enterkeyhint: "search" });
    input.value = q;
    const status = el("p", { class: "search-status", role: "status" });
    const results = el("div", { class: "search-results" });
    const show = () => {
      const val = input.value;
      history.replaceState(null, "", "#search" + (val.trim() ? "=" + encodeURIComponent(val.trim()) : ""));
      const r = runSearch(val);
      results.replaceChildren();
      if (!val.trim()) { status.textContent = ""; return; }
      const n = r.list.length + (r.md ? 1 : 0);
      status.textContent = n ? `${n} ${n === 1 ? "result" : "results"}` : "No videos match that. Try a guest, a song or a show.";
      const items = r.list.map((e) => {
        const li = card(e.v);
        if (e.where.length) li.querySelector(".card").append(el("span", { class: "search-where", text: e.where.join("  /  ") }));
        return li;
      });
      if (r.md) items.unshift(el("li", {}, el("a", { class: "card search-md", href: r.md.href },
        el("div", { class: "thumb" }, poster(r.md.title)),
        el("span", { class: "title", text: r.md.title }),
        el("span", { class: "search-where", text: "MicroDramas · vertical series" }))));
      if (items.length) results.append(el("ul", { class: "grid" }, ...items));
    };
    let t = 0;
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(show, 120); });
    main.append(el("section", { class: "search" },
      el("div", { class: "search-bar" }, input), status, results));
    show();
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }
  // Search link in the menu, and "/" anywhere on the page jumps to it.
  const searchLink = el("a", { href: "#search", class: "nav-search", "aria-label": "Search" },
    el("span", { class: "ns-label", text: "Search" }));
  // Search and "Other" share a group at the right end of the menu, so on narrow screens they wrap together.
  nav.append(el("div", { class: "nav-end" }, searchLink, $("nav-more")));
  // Esc leaves search from anywhere on the results page (not while a video is open), back to the page you came from.
  let lastPage = "";
  const exitSearch = () => { location.hash = lastPage || (pages[0] && pages[0].id) || ""; };
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || searchQuery() === null || dlg.open) return;
    e.preventDefault();
    exitSearch();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || dlg.open) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
    e.preventDefault();
    if (searchQuery() !== null) { const i = document.querySelector(".search-input"); if (i) i.focus(); }
    else location.hash = "search";
  });

  // Routing: #comedy, #music, #other, #about
  const route = () => {
    closeViewer();
    const q = searchQuery();
    if (q !== null) {
      if (wallCleanup) wallCleanup();
      const main = $("main");
      main.replaceChildren();
      renderSearch(main, q);
      searchLink.setAttribute("aria-current", "page");
      return;
    }
    searchLink.removeAttribute("aria-current");
    lastPage = location.hash.slice(1);
    render(lastPage);
  };
  window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });
  route();
})();

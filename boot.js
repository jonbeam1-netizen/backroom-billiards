// The loading screen's picture (index.html #boot; items 34 and 35, Jon, 2026-12-03: "for our loading screen can you use
// a real 8ball from our game? and chalk line for the trail of it spinning? and add a little mini square green felt
// background with wooden rail border behind it all?"). A plain script, not a module, so it draws before the game loads.
// Seen from above: a small square of felt in a wooden rail, the game's own 8-ball (its picture made by view/textures.js
// ballTexture, baked by tools/make-loading-ball.html into this script tag's data-ball) rolling round a circle on it,
// shaded as a ball under a lamp and truly rolling (it turns about the way it travels), with a white chalk line behind it.
// Drawing only; stops when the loading screen is gone. Math.random is only used for the look (the felt and the chalk).
// Item 115 (Jon, 2026-12-02: "our loading screen stutters abunch when loading ... make it ... play smoothly"): the picture
// is drawn in a worker (a side thread, OffscreenCanvas), so the game loading on the page's own thread no longer holds it
// up. Where a browser cannot do that (or with the test switch ?bootworker=0) it is drawn on the page as before. The
// drawing itself is one function, bootPainter, used both ways.
(function () {
  const boot = document.getElementById('boot'), cv0 = document.getElementById('bootTable');
  if (!boot || !cv0 || !cv0.getContext) return;
  const me = document.currentScript, ballUrl = me && me.dataset.ball;
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  /**
   * The loading picture, drawn into a canvas until stop(). Needs nothing from the page, so it can run in a worker.
   * @param {HTMLCanvasElement|OffscreenCanvas} cv
   * @param {number} dpr  device pixels per CSS pixel
   * @param {(s:{frames:number, maxGapMs:number, over50:number, over100:number}) => void} report  how evenly it draws (checks)
   */
  function bootPainter(cv, dpr, report) {
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f => setTimeout(() => f(performance.now()), 16));
    const mk = (w, h) => {
      if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
      const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
    };
    const S = 300;                      // the picture's size in CSS pixels
    const P = Math.round(S * dpr);
    cv.width = cv.height = P;
    const g = cv.getContext('2d');
    const RAIL = 30, CUSH = 9, C = S / 2;
    const PATH = 74, BALL = 17, LAP = 3.6;          // circle radius, ball radius (px), seconds a lap
    const TRAIL = 1.9 * Math.PI;                     // how far round the chalk line reaches behind the ball (radians)

    // ---- the felt in its rail, drawn once
    const bg = mk(P, P);
    const b = bg.getContext('2d'); b.scale(dpr, dpr);
    const rr = (x, y, w, h, r) => { b.beginPath(); b.moveTo(x + r, y); b.arcTo(x + w, y, x + w, y + h, r); b.arcTo(x + w, y + h, x, y + h, r); b.arcTo(x, y + h, x, y, r); b.arcTo(x, y, x + w, y, r); b.closePath(); };
    // wood: a warm reddish brown with long grain lines along each side, darker at the outer edge
    rr(1, 1, S - 2, S - 2, 16);
    let wg = b.createLinearGradient(0, 0, S, S); wg.addColorStop(0, '#6e2c16'); wg.addColorStop(0.5, '#5a2211'); wg.addColorStop(1, '#46190c');
    b.fillStyle = wg; b.fill();
    b.save(); rr(1, 1, S - 2, S - 2, 16); b.clip();
    for (let i = 0; i < 260; i++) {                  // grain: thin lines running along each rail
      const side = i % 4, t = Math.random(), off = 2 + Math.random() * (RAIL - 4), len = 30 + Math.random() * 120, a = 0.05 + Math.random() * 0.12;
      b.strokeStyle = Math.random() < 0.5 ? `rgba(30,8,2,${a})` : `rgba(160,80,40,${a * 0.8})`; b.lineWidth = 0.6 + Math.random() * 1.1;
      b.beginPath();
      const s0 = t * S - len / 2, wob = (Math.random() - 0.5) * 2;
      if (side === 0) { b.moveTo(s0, off); b.lineTo(s0 + len, off + wob); }
      else if (side === 1) { b.moveTo(s0, S - off); b.lineTo(s0 + len, S - off + wob); }
      else if (side === 2) { b.moveTo(off, s0); b.lineTo(off + wob, s0 + len); }
      else { b.moveTo(S - off, s0); b.lineTo(S - off + wob, s0 + len); }
      b.stroke();
    }
    b.restore();
    // the varnish's shine along the top-left rails, a dark line at the outer edge
    rr(1.5, 1.5, S - 3, S - 3, 16); b.strokeStyle = 'rgba(0,0,0,.6)'; b.lineWidth = 2; b.stroke();
    rr(4, 4, S - 8, S - 8, 13); b.strokeStyle = 'rgba(255,200,150,.16)'; b.lineWidth = 1.2; b.stroke();
    // the sights: the game table's pearl diamonds (data/table-styles.json sights: long along the rail, in a thin dark
    // border), drawn small; three on each rail
    const diamond = (x, y, alongX, l, w) => {
      b.beginPath();
      if (alongX) { b.moveTo(x - l, y); b.lineTo(x, y - w); b.lineTo(x + l, y); b.lineTo(x, y + w); }
      else { b.moveTo(x, y - l); b.lineTo(x + w, y); b.lineTo(x, y + l); b.lineTo(x - w, y); }
      b.closePath(); b.fill();
    };
    for (let k = 1; k <= 3; k++) {
      const q = RAIL + (S - 2 * RAIL) * k / 4;
      for (const [x, y, alongX] of [[q, RAIL / 2, true], [q, S - RAIL / 2, true], [RAIL / 2, q, false], [S - RAIL / 2, q, false]]) {
        b.fillStyle = 'rgb(40,22,12)'; diamond(x, y, alongX, 6.6, 3.2);
        b.fillStyle = 'rgb(242,236,222)'; diamond(x, y, alongX, 5.4, 2.4);
      }
    }
    // the cushions: a darker green strip inside the rail, then the bed
    const bx0 = RAIL, bw = S - 2 * RAIL;
    b.fillStyle = '#134a29'; b.fillRect(bx0, bx0, bw, bw);
    const fx0 = RAIL + CUSH, fw = S - 2 * (RAIL + CUSH);
    let fg = b.createRadialGradient(C - 20, C - 30, 10, C, C, fw * 0.75);   // the lamp's pool of light on the cloth
    fg.addColorStop(0, '#2d8a50'); fg.addColorStop(0.6, '#237a43'); fg.addColorStop(1, '#185c32');
    b.fillStyle = fg; b.fillRect(fx0, fx0, fw, fw);
    // the cushion's nose: a lighter line where it meets the bed, its shadow on the bed
    b.strokeStyle = 'rgba(120,200,140,.22)'; b.lineWidth = 1; b.strokeRect(fx0 - 0.5, fx0 - 0.5, fw + 1, fw + 1);
    const sh = b.createLinearGradient(0, fx0, 0, fx0 + 8); sh.addColorStop(0, 'rgba(0,0,0,.28)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    b.fillStyle = sh; b.fillRect(fx0, fx0, fw, 8);
    const sh2 = b.createLinearGradient(fx0, 0, fx0 + 8, 0); sh2.addColorStop(0, 'rgba(0,0,0,.22)'); sh2.addColorStop(1, 'rgba(0,0,0,0)');
    b.fillStyle = sh2; b.fillRect(fx0, fx0, 8, fw);
    // the cloth's fine weave: faint speckle
    for (let i = 0; i < 2600; i++) {
      const x = fx0 + Math.random() * fw, y = fx0 + Math.random() * fw;
      b.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,.07)' : 'rgba(170,230,180,.05)'; b.fillRect(x, y, 1, 1);
    }

    // ---- the chalk: fixed grain along the circle, so the line does not flicker
    const STEPS = 720, grain = [];
    for (let i = 0; i < STEPS; i++) {
      const dots = [];
      for (let k = 0; k < 3; k++) dots.push([(Math.random() - 0.5) * 3.2, (Math.random() - 0.5) * 2.2, 0.5 + Math.random() * 0.5, 0.6 + Math.random() * 0.9]);
      grain.push(dots);
    }

    // ---- the ball: its picture, and how it is turned now (a 3 x 3 turn, rows are the body's axes in the world)
    let tex = null, TW = 0, TH = 0;
    /** The ball's picture, once it is decoded (the page decodes it and hands the pixels over). @param {{data:Uint8ClampedArray, w:number, h:number}} t */
    const setTex = t => { tex = t.data; TW = t.w; TH = t.h; };
    // world: x right, y up toward the viewer, z down the picture. Start with the 8 facing up at the viewer.
    let M = [1, 0, 0, 0, 0, -1, 0, 1, 0];   // body = M * world (rows); the number circle (+z on the ball) faces up
    const rot = (ax, ay, az, a) => {        // turn the ball by a about the world axis (ax, ay, az): M = M * R(-a)
      const c = Math.cos(a), s = -Math.sin(a), t = 1 - c;   // R(-a): body = M * world, so a turn of the ball by a is M * R(a) transposed
      const R = [t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay,
                 t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax,
                 t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c];
      const N = new Array(9);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) N[i * 3 + j] = M[i * 3] * R[j] + M[i * 3 + 1] * R[3 + j] + M[i * 3 + 2] * R[6 + j];
      M = N;
    };
    const BP = Math.ceil(2 * BALL * dpr) + 2, ballCv = mk(BP, BP);
    const bctx = ballCv.getContext('2d'), bimg = bctx.createImageData(BP, BP);
    const L = (() => { const v = [-0.45, 0.8, -0.4], n = Math.hypot(...v); return v.map(x => x / n); })();   // the lamp: up, toward the top left
    const Hh = (() => { const v = [L[0], L[1] + 1, L[2]], n = Math.hypot(...v); return v.map(x => x / n); })();
    const lin = new Float32Array(256); for (let i = 0; i < 256; i++) lin[i] = Math.pow(i / 255, 2.2);
    function drawBall() {
      const d = bimg.data, rpx = BALL * dpr, cpx = BP / 2;
      for (let py = 0; py < BP; py++) for (let px = 0; px < BP; px++) {
        const o = (py * BP + px) * 4, x = (px + 0.5 - cpx) / rpx, z = (py + 0.5 - cpx) / rpx, q = x * x + z * z;
        if (q > 1) { d[o + 3] = 0; continue; }
        const y = Math.sqrt(1 - q);
        let r = 0.06, gg = 0.06, bb = 0.07;
        if (tex) {
          const ux = M[0] * x + M[1] * y + M[2] * z, uy = M[3] * x + M[4] * y + M[5] * z, uz = M[6] * x + M[7] * y + M[8] * z;
          const th = Math.acos(Math.max(-1, Math.min(1, uy)));
          let ph = Math.atan2(uz, -ux); if (ph < 0) ph += 2 * Math.PI;
          const ti = Math.min(TW - 1, Math.floor(ph / (2 * Math.PI) * TW)), tj = Math.min(TH - 1, Math.floor(th / Math.PI * TH));
          const t = (tj * TW + ti) * 4;
          r = lin[tex[t]]; gg = lin[tex[t + 1]]; bb = lin[tex[t + 2]];
        }
        const nl = Math.max(0, x * L[0] + y * L[1] + z * L[2]), nh = Math.max(0, x * Hh[0] + y * Hh[1] + z * Hh[2]);
        const dif = 0.18 + 0.95 * nl, spec = Math.pow(nh, 70) * 1.6 + Math.pow(nh, 12) * 0.06;
        const rim = 1 - 0.35 * Math.pow(1 - y, 2);                                   // a little darker toward the edge
        const edge = Math.min(1, (1 - Math.sqrt(q)) * rpx * 1.5);                    // a soft outline
        const out = v => Math.round(255 * Math.pow(Math.min(1, v), 1 / 2.2));
        d[o] = out(r * dif * rim + spec); d[o + 1] = out(gg * dif * rim + spec); d[o + 2] = out(bb * dif * rim + spec); d[o + 3] = Math.round(255 * edge);
      }
      bctx.putImageData(bimg, 0, 0);
    }

    let ang = -Math.PI / 2, last = performance.now(), going = true, hidden = false;
    // for the checks (item 115): how evenly the pictures come, from the first picture until the loading screen goes
    let frames = 0, prevFrame = 0, maxGap = 0, over50 = 0, over100 = 0, lastReport = 0;
    const gaps = [];   // the pauses over 0.1 s: [when it started (ms since the page began), how long]
    function frame(now) {
      if (!going) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      if (hidden) { prevFrame = 0; raf(frame); return; }
      if (prevFrame) { const gap = now - prevFrame; if (gap > maxGap) maxGap = gap; if (gap > 50) over50++; if (gap > 100) { over100++; if (gaps.length < 30) gaps.push([Math.round(prevFrame), Math.round(gap)]); } }
      prevFrame = now; frames++;
      if (frames === 1 || now - lastReport > 250) { lastReport = now; report({ frames, maxGapMs: Math.round(maxGap), over50, over100, gaps: gaps.slice(), origin: performance.timeOrigin }); }
      const da = 2 * Math.PI * dt / LAP;
      ang += da;
      // roll: it travels PATH * da along (-sin, cos) in (x, z); it turns about up x travel = (tz, 0, -tx) by distance / radius
      const tx = -Math.sin(ang), tz = Math.cos(ang);
      rot(tz, 0, -tx, PATH * da / BALL);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(bg, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      // the chalk line behind the ball, fading toward its tail
      const cur = Math.floor(((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI) * STEPS);
      const n = Math.floor(TRAIL / (2 * Math.PI) * STEPS);
      for (let k = 4; k < n; k++) {
        const i = ((cur - k) % STEPS + STEPS) % STEPS, a = i / STEPS * 2 * Math.PI, fade = Math.pow(1 - k / n, 1.4);
        const cx = C + PATH * Math.cos(a), cz = C + PATH * Math.sin(a);
        for (const [dr, dt2, al, sz] of grain[i]) {
          g.fillStyle = `rgba(236,236,228,${(al * fade * 0.8).toFixed(3)})`;   // white chalk (Jon, 2026-12-03: "make the chalk white not blue")
          g.fillRect(cx + Math.cos(a) * dr - Math.sin(a) * dt2 - sz / 2, cz + Math.sin(a) * dr + Math.cos(a) * dt2 - sz / 2, sz, sz);
        }
      }
      // the ball's shadow (the lamp is up and to the top left, so it falls a little to the bottom right), then the ball
      const x = C + PATH * Math.cos(ang), z = C + PATH * Math.sin(ang);
      const shg = g.createRadialGradient(x + 3, z + 4, BALL * 0.3, x + 3, z + 4, BALL * 1.25);
      shg.addColorStop(0, 'rgba(0,0,0,.5)'); shg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = shg; g.beginPath(); g.arc(x + 3, z + 4, BALL * 1.25, 0, 7); g.fill();
      drawBall();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(ballCv, Math.round(x * dpr - BP / 2), Math.round(z * dpr - BP / 2));
      raf(frame);
    }
    raf(frame);
    return {
      setTex,
      /** @param {boolean} h */
      setHidden(h) { hidden = h; },
      stop() { going = false; },
    };
  }

  // the checks read this (GAME.debug.boot): which way it draws, and how evenly
  const stats = { mode: '', frames: 0, maxGapMs: 0, over50: 0, over100: 0 };
  const report = s => { Object.assign(stats, s); document.documentElement.dataset.bootStats = JSON.stringify(stats); };

  // the ball's picture: decoded here (a small picture packed into this script tag), its pixels handed to the painter
  let texReady = null;
  const onTex = [];
  if (ballUrl) {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      texReady = { data: x.getImageData(0, 0, im.width, im.height).data, w: im.width, h: im.height };
      for (const f of onTex) f(texReady);
    };
    im.src = ballUrl;
  }
  const whenTex = f => { if (texReady) f(texReady); else onTex.push(f); };

  /** Draws on the page itself, as before item 115. @param {HTMLCanvasElement} cv */
  function onPage(cv) {
    stats.mode = 'page'; report({});
    const p = bootPainter(cv, dpr, report);
    whenTex(t => p.setTex(t));
    const hid = () => p.setHidden(document.hidden);
    document.addEventListener('visibilitychange', hid); hid();
    return { stop() { p.stop(); document.removeEventListener('visibilitychange', hid); } };
  }

  /** Draws in a worker; null when this browser cannot. @param {HTMLCanvasElement} cv */
  function inWorker(cv) {
    if (/[?&]bootworker=0\b/.test(location.search)) return null;   // test only: the old way, to compare
    if (typeof Worker !== 'function' || typeof OffscreenCanvas === 'undefined' || !cv.transferControlToOffscreen) return null;
    let w, url;
    try {
      const src = 'const bootPainter = ' + bootPainter.toString() + ';\n' +
        'let p = null;\n' +
        'onmessage = e => { const m = e.data;\n' +
        '  if (m.canvas) p = bootPainter(m.canvas, m.dpr, s => postMessage(s));\n' +
        '  if (m.tex && p) p.setTex(m.tex);\n' +
        '  if (m.hidden !== undefined && p) p.setHidden(m.hidden);\n' +
        '  if (m.stop) { if (p) p.stop(); close(); } };\n';
      url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      w = new Worker(url);
    } catch (e) { if (url) URL.revokeObjectURL(url); return null; }
    const off = cv.transferControlToOffscreen();
    w.postMessage({ canvas: off, dpr }, [off]);
    stats.mode = 'worker'; report({});
    let alive = false, done = false, fallback = null;
    // a worker that fails, or draws nothing within 2 s: a fresh canvas in its place, drawn on the page
    const giveUp = () => {
      if (alive || done) return;
      done = true; try { w.terminate(); } catch (e) {}
      const nc = /** @type {HTMLCanvasElement} */ (cv.cloneNode(false)); cv.replaceWith(nc); fallback = onPage(nc);
    };
    w.onmessage = e => { alive = true; report(e.data); };
    w.onerror = giveUp;
    setTimeout(giveUp, 2000);
    whenTex(t => { if (!done) w.postMessage({ tex: t }); });   // a copy: the page keeps its own for a fallback
    const hid = () => { if (!done) w.postMessage({ hidden: document.hidden }); };
    document.addEventListener('visibilitychange', hid); hid();
    return { stop() { document.removeEventListener('visibilitychange', hid); if (fallback) fallback.stop(); if (!done) { done = true; w.postMessage({ stop: true }); } } };
  }

  const painter = inWorker(cv0) || onPage(cv0);
  // it stops when the loading screen is taken away (main.js removes #boot after its fade)
  const mo = new MutationObserver(() => { if (!document.body.contains(boot)) { mo.disconnect(); painter.stop(); } });
  mo.observe(document.body, { childList: true });
})();

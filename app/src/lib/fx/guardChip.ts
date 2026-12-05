// @ts-nocheck -- ported as-is from the design handoff (breakwater-design-handoff/src/lib/guardChip.js).
// Canvas 2D scenes. mountScene(canvas, 'chip', ['k','w','n','k']) -> { stop }. 'hero' = sea wall (no longer used on the landing).
function bwScene(cv, kind, states) {
  var C = Math.cos(Math.PI / 6), raf = 0, alive = true, visible = true, t0 = performance.now(), last = 0;
  var W = kind === 'hero' ? 640 : 360, H = kind === 'hero' ? 460 : 270;
  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  function hex(s) { s = (s || '').trim(); if (s[0] !== '#') return [128, 128, 128]; if (s.length === 4) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]; return [parseInt(s.substr(1, 2), 16), parseInt(s.substr(3, 2), 16), parseInt(s.substr(5, 2), 16)]; }
  function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
  function mul(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
  function rgb(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a == null ? 1 : a) + ')'; }
  function cl(v, a, b) { return v < a ? a : v > b ? b : v; }
  var th = {};
  function readTheme() {
    var cs = getComputedStyle(cv);
    th.ac = hex(cs.getPropertyValue('--ac')); th.bg = hex(cs.getPropertyValue('--bg')); th.tx = hex(cs.getPropertyValue('--tx'));
    th.ok = hex(cs.getPropertyValue('--ok')); th.wa = hex(cs.getPropertyValue('--wa')); th.no = hex(cs.getPropertyValue('--no'));
    th.light = (th.bg[0] + th.bg[1] + th.bg[2]) > 380;
  }
  // seeded random
  var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }

  var ctx = cv.getContext('2d'), u, ox, oy;
  function P(x, y, z) { return [ox + (x - y) * u * C, oy + (x + y) * u * 0.5 - z * u]; }
  function quad(pts, fill, stroke, lw) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }
  var L = [-0.35, 0.62, 0.7]; (function () { var m = Math.hypot(L[0], L[1], L[2]); L = [L[0] / m, L[1] / m, L[2] / m]; })();
  function box(x, y, z, dx, dy, dz, base, edge) {
    var top = [P(x, y, z + dz), P(x + dx, y, z + dz), P(x + dx, y + dy, z + dz), P(x, y + dy, z + dz)];
    var fr = [P(x, y + dy, z), P(x + dx, y + dy, z), P(x + dx, y + dy, z + dz), P(x, y + dy, z + dz)];
    var en = [P(x + dx, y, z), P(x + dx, y + dy, z), P(x + dx, y + dy, z + dz), P(x + dx, y, z + dz)];
    var lt = th.light;
    quad(fr, rgb(mul(base, lt ? 0.86 : 0.78)), edge, 0.6);
    quad(en, rgb(mul(base, lt ? 0.66 : 0.5)), edge, 0.6);
    quad(top, rgb(mul(base, lt ? 1.08 : 1.22)), edge, 0.6);
  }
  function vignette(cx, cy, rx, ry, inner) { ctx.save(); ctx.globalCompositeOperation = 'destination-in'; ctx.translate(cx, cy); ctx.scale(rx, ry); var g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(inner, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(-10, -10, 20, 20); ctx.restore(); }
  function line(a, b, col, lw) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke(); }

  // ---------- HERO: sea wall + waves ----------
  var toe = [], spray = [], lastY0 = 99;
  (function () { var x = 0; seed = 11; while (x < 14) { var l = Math.min(14 - x, 0.7 + rnd() * 0.7); toe.push([x, l, 0.45 + rnd() * 0.4, 0.95]); x += l; } })();
  var WX0 = -8, WX1 = 22, STEP = 0.5;
  function chop(x, y, t) { return 0.07 * Math.sin(1.2 * x + 1.9 * t) + 0.05 * Math.sin(1.6 * y - 1.5 * t + 0.4 * x) + 0.035 * Math.sin(0.7 * x + 1.1 * y + 2.6 * t); }
  function swellAt(x, y, y0, amp) { var d = y - y0 - 0.35 * Math.sin(0.33 * x + 1.2); var w = d < 0 ? 0.28 : 1.3; return amp * Math.exp(-(d * d) / w) + 0.3 * amp * Math.exp(-((d - 2.4) * (d - 2.4)) / 1.6); }
  function hero(t) {
    var T = 7, p = (t % T) / T, y0 = 12.5 - p * 11.6, amp = 0.28 + 0.5 * cl(1 - (y0 - 1.6) / 10, 0, 1);
    if (y0 < 2.2) amp *= cl((y0 - 0.9) / 1.3, 0, 1);
    var wallBase = th.light ? [196, 205, 212] : [52, 64, 74];
    var deep = th.light ? mix(th.bg, [110, 140, 152], 0.42) : mix(th.bg, th.ac, 0.06);
    var lit = th.light ? mix([255, 255, 255], th.ac, 0.22) : mix(th.bg, th.ac, 0.42);
    var cx = W * 0.5, cy = H * 0.52, rx = W * 0.56, ry = H * 0.56;
    function fade(s) { var dx = (s[0] - cx) / rx, dy = (s[1] - cy) / ry, d = Math.sqrt(dx * dx + dy * dy); return cl((1 - d) / 0.35, 0, 1); }
    function water(y1, y2, calm, mode) {
      var nx = Math.round((WX1 - WX0) / STEP), ny = Math.round((y2 - y1) / STEP), Z = [], i, j;
      for (j = 0; j <= ny; j++) { Z[j] = []; for (i = 0; i <= nx; i++) { var x = WX0 + i * STEP, y = y1 + j * STEP; Z[j][i] = 0.25 + (calm ? 0.25 * chop(x, y, t * 0.6) * cl((1.5 - y) / 1.5, 0, 1) : (chop(x, y, t) + swellAt(x, y, y0, amp)) * cl((y - 1.5) / 1.2, 0, 1)); } }
      for (j = 0; j < ny; j++) {
        for (i = 0; i < nx; i++) {
          var x = WX0 + i * STEP, y = y1 + j * STEP;
          if (mode === 'front' && y < 2.5 && x >= 0 && x < 14) continue;
          if (mode === 'back' && y >= 0 && x >= 0) continue;
          if (mode === 'end' && (x < 14 || y < 0)) continue;
          var z00 = Z[j][i], z10 = Z[j][i + 1], z01 = Z[j + 1][i], z11 = Z[j + 1][i + 1];
          var gx = (z10 + z11 - z00 - z01) / (2 * STEP), gy = (z01 + z11 - z00 - z10) / (2 * STEP);
          var n = [-gx, -gy, 1], m = Math.hypot(n[0], n[1], n[2]); n = [n[0] / m, n[1] / m, n[2] / m];
          var lam = cl(n[0] * L[0] + n[1] * L[1] + n[2] * L[2], 0, 1);
          var hgt = (z00 + z11) / 2 - 0.25;
          var col = mix(deep, lit, cl(Math.pow(lam, 3) * 0.9 + hgt * 0.9, 0, 1));
          var spec = Math.pow(cl(n[1] * 0.5 + n[2] * 0.85 - 0.1, 0, 1), 40);
          col = mix(col, th.light ? [255, 255, 255] : th.tx, cl(spec * 0.5 + (hgt > 0.45 ? (hgt - 0.45) * 1.2 : 0), 0, 0.85));
          var a = P(x, y, z00), b = P(x + STEP, y, z10), c = P(x + STEP, y + STEP, z11), d = P(x, y + STEP, z01);
                    quad([a, b, c, d], rgb(col));
          if (j % 2 === 0) line(a, b, rgb(th.ac, 0.08 + cl(hgt, 0, 0.6) * 0.5), 0.8);
        }
      }
    }
    water(-9, 1.5, true, 'back');
    // wall
    var edge = rgb(th.light ? [120, 132, 142] : [20, 26, 31], 0.9);
    box(0, 0, 0, 14, 1.6, 2.0, wallBase, edge);
    // masonry joints on front face and top
    var jc = rgb(th.light ? [140, 152, 160] : [26, 33, 39], 0.9);
    for (var k = 1; k < 4; k++) line(P(0, 1.6, k * 0.5), P(14, 1.6, k * 0.5), jc, 0.8);
    for (k = 0; k < 4; k++) for (var xx = (k % 2) * 0.9 + 1.8; xx < 14; xx += 1.8) line(P(xx, 1.6, k * 0.5), P(xx, 1.6, k * 0.5 + 0.5), jc, 0.8);
    for (xx = 1.8; xx < 14; xx += 1.8) line(P(xx, 0.45, 2.0), P(xx, 1.6, 2.0), jc, 0.8);
    box(0, 0, 2.0, 14, 0.45, 0.7, wallBase, edge);
    // accent crown lines
    ctx.save(); ctx.shadowColor = rgb(th.ac, 0.9); ctx.shadowBlur = th.light ? 0 : 10;
    line(P(0, 0.45, 2.7), P(14, 0.45, 2.7), rgb(th.ac), 1.6);
    line(P(14, 0, 2.7), P(14, 0.45, 2.7), rgb(th.ac), 1.6);
    line(P(0, 1.6, 2.0), P(14, 1.6, 2.0), rgb(th.ac, 0.65), 1.1);
    line(P(14, 1.6, 2.0), P(14, 0.45, 2.0), rgb(th.ac, 0.65), 1.1);
    ctx.restore();
    water(0, 1.5, true, 'end');
    // toe armour
    for (k = 0; k < toe.length; k++) { var tb = toe[k]; box(tb[0], 1.6, 0, tb[1] - 0.05, tb[3], tb[2], mul(wallBase, 0.92), edge); }
    water(1.5, 13, false, 'front');
    // spray
    if (lastY0 > 2.0 && y0 <= 2.0 && !reduce) { for (k = 0; k < 110; k++) spray.push({ x: rnd() * 14, y: 2.5 + rnd() * 0.3, z: 0.5, vx: (rnd() - 0.5) * 0.6, vy: 0.3 + rnd() * 1.2, vz: 1.8 + rnd() * 3.4, life: 0, r: 0.6 + rnd() * 1.6 }); }
    lastY0 = y0;
    var dt = 1 / 30;
    for (k = spray.length - 1; k >= 0; k--) {
      var s = spray[k]; s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.vz -= 9 * dt;
      if (s.z < 0.2 || s.life > 1.4) { spray.splice(k, 1); continue; }
      var sp = P(s.x, s.y, s.z); ctx.fillStyle = rgb(th.light ? mix(th.ac, [255, 255, 255], 0.2) : mix(th.tx, th.ac, 0.4), cl(1 - s.life / 1.4, 0, 1) * 0.85);
      ctx.beginPath(); ctx.arc(sp[0], sp[1], s.r * (1.2 - s.life * 0.5), 0, 6.283); ctx.fill();
    }
    vignette(W * 0.5, H * 0.5, W * 0.5, H * 0.5, 0.55);
  }

  // ---------- CHIP: four circuits ----------
  var circuits = [
    { n: 51, x: 2.2, y: 2.2, tr: [[0.5, 4], [2.2, 4]] },
    { n: 98, x: 6.2, y: 2.2, tr: [[8, 0.5], [8, 2.2]] },
    { n: 135, x: 2.2, y: 6.2, tr: [[4, 11.5], [4, 9.8]] },
    { n: 8, x: 6.2, y: 6.2, tr: [[11.5, 8], [9.8, 8]] }
  ];
  circuits.forEach(function (c, i) {
    var cols = Math.ceil(Math.sqrt(c.n)), cells = []; seed = 3 + i * 17;
    for (var k = 0; k < c.n; k++) cells.push({ c: k % cols, r: Math.floor(k / cols), ph: rnd() });
    if (c.n === 8) { cells[7].c = 1; cells[7].r = 2; }
    c.cols = cols; c.cells = cells; c.flash = 0;
  });
  var deco = [[[0.5, 6.8], [2.0, 6.8]], [[0.5, 8.6], [2.0, 8.6]], [[5.2, 0.5], [5.2, 2.0]], [[9.4, 0.5], [9.4, 2.0]], [[11.5, 4.6], [10, 4.6]], [[11.5, 6.2], [10, 6.2]], [[6.6, 11.5], [6.6, 10]], [[8.8, 11.5], [8.8, 10]], [[0.5, 2.8], [2.0, 2.8]]];
  function stateCol(s) { return s === 'n' ? th.no : s === 'w' ? th.wa : th.ok; }
  function chip(t) {
    var lt = th.light;
    var pkg = lt ? [214, 221, 226] : [30, 38, 45], die = lt ? [190, 199, 206] : [20, 26, 31];
    var edge = rgb(lt ? [150, 160, 168] : [12, 16, 19], 0.9);
    // pins
    for (var k = 0; k < 13; k++) {
      var q = 0.6 + k * 0.85;
      box(q, 12, 0, 0.35, 0.45, 0.14, lt ? [170, 178, 185] : [96, 108, 118], edge);
    }
    box(0, 0, 0, 12, 12, 0.6, pkg, edge);
    for (k = 0; k < 13; k++) { q = 0.6 + k * 0.85; box(12, q, 0, 0.45, 0.35, 0.14, lt ? [170, 178, 185] : [96, 108, 118], edge); }
    // traces
    deco.forEach(function (d) { line(P(d[0][0], d[0][1], 0.6), P(d[1][0], d[1][1], 0.6), rgb(th.ac, 0.18), 1); });
    circuits.forEach(function (c) { line(P(c.tr[0][0], c.tr[0][1], 0.6), P(c.tr[1][0], c.tr[1][1], 0.6), rgb(th.ac, 0.45), 1.2); });
    box(2, 2, 0.6, 8, 8, 0.22, die, edge);
    ctx.save(); ctx.shadowColor = rgb(th.ac, 0.8); ctx.shadowBlur = lt ? 0 : 8;
    quad([P(2, 2, 0.82), P(10, 2, 0.82), P(10, 10, 0.82), P(2, 10, 0.82)], null, rgb(th.ac, 0.7), 1);
    ctx.restore();
    // pulses: one circuit at a time
    var per = 2.2, idx = Math.floor(t / per) % 4, ph = (t % per) / per;
    circuits.forEach(function (c, i) {
      if (i === idx && ph > 0.45 && ph < 0.5) c.flash = 1;
      c.flash = Math.max(0, c.flash - 0.025);
      var sc = stateCol(states[i]), size = 3.6 / c.cols, g = size * 0.18;
      for (var k = 0; k < c.cells.length; k++) {
        var cell = c.cells[k], x = c.x + cell.c * size + g, y = c.y + cell.r * size + g, s2 = size - 2 * g;
        var s3 = s2; if (c.n === 8 && k === 7) { s3 = size * 2 - 2 * g; }
        var flick = 0.5 + 0.5 * Math.sin(t * 3 + cell.ph * 20);
        var lvl = cl(0.32 + 0.18 * flick * (reduce ? 0 : 1) + c.flash * (0.4 + 0.3 * cell.ph), 0, 1);
        quad([P(x, y, 0.83), P(x + s3, y, 0.83), P(x + s3, y + s2, 0.83), P(x, y + s2, 0.83)], rgb(mix(die, sc, lvl)));
      }
      var lp = P(c.x + 1.8, c.y + 1.8, 0.83);
      ctx.font = '600 11px ' + (getComputedStyle(cv).getPropertyValue('--font-geist-mono') || '"Geist Mono"') + ', ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = rgb(lt ? [255, 255, 255] : th.bg, 0.85); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(lp[0] - 14, lp[1] - 9, 28, 18, 9); else ctx.rect(lp[0] - 14, lp[1] - 9, 28, 18); ctx.fill();
      ctx.fillStyle = rgb(lt ? [12, 18, 24] : th.tx, 0.95);
      ctx.fillText('C' + (i + 1), lp[0], lp[1]);
      if (i === idx && ph < 0.47 && !reduce) {
        var k2 = ph / 0.47, a = c.tr[0], b = c.tr[1];
        var px = a[0] + (b[0] - a[0]) * k2, py = a[1] + (b[1] - a[1]) * k2, pp = P(px, py, 0.62);
        ctx.save(); ctx.shadowColor = rgb(sc); ctx.shadowBlur = 12; ctx.fillStyle = rgb(sc);
        ctx.beginPath(); ctx.arc(pp[0], pp[1], 2.6, 0, 6.283); ctx.fill(); ctx.restore();
      }
    });
  }

  function size() {
    var cw = cv.clientWidth || W, dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(cw * dpr), h = Math.round(cw * H / W * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
  }
  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!visible || now - last < 30) return;
    last = now; draw((now - t0) / 1000);
  }
  function draw(t) {
    size(); readTheme(); ctx.clearRect(0, 0, W, H);
    if (kind === 'hero') { u = 24; ox = W * 0.4; oy = 128; hero(t); }
    else { u = 15.5; ox = W * 0.5; oy = 38; chip(t); }
  }
  var io = null;
  try { io = new IntersectionObserver(function (e) { visible = e[0].isIntersecting; }); io.observe(cv); } catch (e) {}
  if (reduce) { draw(kind === 'hero' ? 5.2 : 0.9); var mo = null; try { mo = new MutationObserver(function () { draw(kind === 'hero' ? 5.2 : 0.9); }); mo.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['class'] }); } catch (e) {} return { stop: function () { alive = false; if (io) io.disconnect(); if (mo) mo.disconnect(); } }; }
  raf = requestAnimationFrame(frame);
  return { stop: function () { alive = false; cancelAnimationFrame(raf); if (io) io.disconnect(); } };
}

export { bwScene as mountScene };

// @ts-nocheck -- ported as-is from the design handoff (breakwater-design-handoff/src/lib/bracketCursor.js).
// Bracket cursor. mountBracketCursor(boxEl, dotEl) -> { fine, stop }
function bwCursor(box, dot) {
  var fine = false; try { fine = window.matchMedia('(pointer: fine)').matches; } catch (e) {}
  if (!fine || !box || !dot) return { stop: function () {}, fine: false };
  var reduce = false; try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  var px = -100, py = -100, x = -100, y = -100, w = 30, h = 30, over = null, shown = false, raf = 0, alive = true;
  function mv(e) { px = e.clientX; py = e.clientY; over = e.target && e.target.closest ? e.target.closest('a,button') : null; if (!shown) { shown = true; box.style.opacity = 1; dot.style.opacity = 1; x = px - 15; y = py - 15; } }
  function lv() { shown = false; box.style.opacity = 0; dot.style.opacity = 0; }
  function dn() { box.style.scale = '0.85'; } function up() { box.style.scale = '1'; }
  window.addEventListener('mousemove', mv, { passive: true });
  document.addEventListener('mouseleave', lv); window.addEventListener('mousedown', dn); window.addEventListener('mouseup', up);
  function loop() {
    if (!alive) return; raf = requestAnimationFrame(loop);
    var tx, ty, tw, th;
    if (over && document.contains(over)) { var r = over.getBoundingClientRect(); tx = r.left - 6; ty = r.top - 6; tw = r.width + 12; th = r.height + 12; box.classList.add('on'); }
    else { tx = px - 15; ty = py - 15; tw = 30; th = 30; box.classList.remove('on'); }
    var k = reduce ? 1 : 0.2;
    x += (tx - x) * k; y += (ty - y) * k; w += (tw - w) * k; h += (th - h) * k;
    box.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'; box.style.width = w.toFixed(1) + 'px'; box.style.height = h.toFixed(1) + 'px';
    dot.style.transform = 'translate(' + (px - 3) + 'px,' + (py - 3) + 'px)';
  }
  raf = requestAnimationFrame(loop);
  return { fine: true, stop: function () { alive = false; cancelAnimationFrame(raf); window.removeEventListener('mousemove', mv); document.removeEventListener('mouseleave', lv); window.removeEventListener('mousedown', dn); window.removeEventListener('mouseup', up); } };
}

export { bwCursor as mountBracketCursor };

// Charts, drawn as SVG at the exact width of their card. Long histories are thinned to what the screen can show,
// so a chart of 10,000 games draws as fast as one of 500.
import { h, showTip, hideTip } from './ui.js';

const M = { top: 12, right: 14, bottom: 26, left: 48 };

export function ticks(lo, hi, count = 5) {
  const raw = (hi - lo) / count || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).reduce((a, b) => (Math.abs(Math.log(b / raw)) < Math.abs(Math.log(a / raw)) ? b : a));
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

// keeps the first, lowest, highest and last point of every pixel column
export function thin(points, X, width) {
  if (points.length <= width * 2) return points;
  const out = [];
  let i = 0;
  while (i < points.length) {
    const px = Math.floor(X(points[i].x));
    let lo = i, hi = i, j = i;
    while (j < points.length && Math.floor(X(points[j].x)) === px) { if (points[j].y < points[lo].y) lo = j; if (points[j].y > points[hi].y) hi = j; j++; }
    for (const k of [...new Set([i, lo, hi, j - 1])].sort((a, b) => a - b)) out.push(points[k]);
    i = j;
  }
  return out;
}

function mount(height, label, draw) {
  const box = h('div.chart', { style: { height: height + 'px' } });
  let width = 0;
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (!w || w === width) return;
    width = w;
    const svg = h('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': label });
    draw(svg, w);
    box.replaceChildren(svg);
  }).observe(box);
  return box;
}
function yAxis(svg, w, Y, lo, hi, fmt) {
  for (const v of ticks(lo, hi, 5)) {
    svg.append(h('line.grid-line' + (v === 0 ? '.zero' : ''), { x1: M.left, x2: w - M.right, y1: Y(v), y2: Y(v) }),
      h('text', { x: M.left - 8, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
  }
}

// series: [{ name, color, points: [{ x, y, … }] }], points sorted by x
// xTicks(lo, hi, count) → [{ x, label }] · tip(x, [{ series, point }]) → tooltip content · ref: { y, label }
export function lineChart({ series, label, height = 260, yFmt, xTicks, tip, ref, zero, area, onpick }) {
  return mount(height, label, (svg, w) => {
    const all = series.flatMap((s) => s.points);
    let x0 = Infinity, x1 = -Infinity, y0 = zero ? 0 : Infinity, y1 = zero ? 0 : -Infinity;
    for (const p of all) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    if (ref) { y0 = Math.min(y0, ref.y); y1 = Math.max(y1, ref.y); }
    const room = (y1 - y0 || 10) * 0.07;
    y0 -= room; y1 += room;
    const X = (v) => M.left + (w - M.left - M.right) * (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0));
    const Y = (v) => height - M.bottom - (height - M.top - M.bottom) * (v - y0) / (y1 - y0);
    yAxis(svg, w, Y, y0, y1, yFmt);
    for (const t of xTicks(x0, x1, Math.max(2, Math.floor(w / 130)))) svg.append(h('text', { x: Math.min(w - M.right - 14, Math.max(M.left + 14, X(t.x))), y: height - 6, 'text-anchor': 'middle' }, t.label));
    for (const s of series) {
      const pts = thin(s.points, X, w);
      const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join('');
      if (area && pts.length > 1) svg.append(h('path', { d: `${d}L${X(pts[pts.length - 1].x)} ${height - M.bottom}L${X(pts[0].x)} ${height - M.bottom}Z`, style: { fill: s.color, opacity: '.09' } }));
      svg.append(h('path.line', { d, style: { stroke: s.color } }));
    }
    if (ref) svg.append(h('line.ref', { x1: M.left, x2: w - M.right, y1: Y(ref.y), y2: Y(ref.y) }), h('text', { x: M.left + 6, y: Y(ref.y) - 6 }, ref.label));
    for (const s of series) { const p = s.points[s.points.length - 1]; svg.append(h('circle.dot', { cx: X(p.x), cy: Y(p.y), r: 5, style: { fill: s.color } })); }

    // hover and arrow keys: snap to the nearest game
    const xs = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);
    const cross = h('line.cross', { y1: M.top, y2: height - M.bottom, visibility: 'hidden' });
    const dots = series.map((s) => h('circle.dot', { r: 5, visibility: 'hidden', style: { fill: s.color } }));
    const upTo = (pts, x) => { let lo = 0, hi = pts.length - 1; if (pts[0].x > x) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m].x <= x) lo = m; else hi = m - 1; } return pts[lo]; };
    let at = xs.length - 1, picked = null;
    const show = (k, cy) => {
      at = k;
      const x = xs[k], px = X(x), hits = series.map((s) => ({ series: s, point: upTo(s.points, x) })).filter((v) => v.point);
      picked = hits[0] && hits[0].point;
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      series.forEach((s, i) => { const v = hits.find((q) => q.series === s); dots[i].setAttribute('visibility', v ? 'visible' : 'hidden'); if (v) { dots[i].setAttribute('cx', px); dots[i].setAttribute('cy', Y(v.point.y)); } });
      const r = svg.getBoundingClientRect();
      showTip(r.left + px, cy ?? r.top + height / 2, tip(x, hits));
    };
    const hide = () => { cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); hideTip(); };
    let frame = 0;
    const cover = h('rect', { x: M.left, y: 0, width: Math.max(0, w - M.left - M.right), height, fill: 'transparent', tabindex: 0, style: { outline: 'none', cursor: onpick ? 'pointer' : 'default' },
      onpointermove: (e) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
        const v = x0 + (e.clientX - svg.getBoundingClientRect().left - M.left) / (w - M.left - M.right) * (x1 - x0);
        let lo = 0, hi = xs.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] < v) lo = m; else hi = m; }
        show(v - xs[lo] < xs[hi] - v ? lo : hi, e.clientY);
      }); },
      onpointerleave: () => { cancelAnimationFrame(frame); hide(); }, onblur: hide, onfocus: (e) => { if (e.target.matches(':focus-visible')) show(at); },
      onkeydown: (e) => { const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -25, PageDown: 25 }[e.key]; if (step) { e.preventDefault(); show(Math.max(0, Math.min(xs.length - 1, at + step))); } },
      onclick: () => picked && onpick && onpick(picked) });
    svg.append(cross, ...dots, cover);
  });
}

// bars above and below zero: [{ label, value, tip }]
export function barChart({ bars, label, height = 220, yFmt }) {
  return mount(height, label, (svg, w) => {
    const inner = w - M.left - M.right;
    const shown = bars.slice(-Math.max(6, Math.floor(inner / 18)));
    let lo = Math.min(0, ...shown.map((b) => b.value)), hi = Math.max(0, ...shown.map((b) => b.value));
    const room = (hi - lo || 10) * 0.06;
    if (lo < 0) lo -= room; hi += room;
    const Y = (v) => height - M.bottom - (height - M.top - M.bottom) * (v - lo) / (hi - lo);
    yAxis(svg, w, Y, lo, hi, yFmt);
    const slot = inner / shown.length, bw = Math.min(24, slot - 2), every = Math.ceil(64 / slot);
    shown.forEach((b, i) => {
      const x = M.left + slot * i + (slot - bw) / 2, y = Y(b.value), z = Y(0), up = b.value >= 0, r = Math.min(4, Math.abs(y - z), bw / 2);
      const d = up ? `M${x} ${z}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y + r}V${z}Z` : `M${x} ${z}V${y - r}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y - r}V${z}Z`;
      const show = (e) => { const q = svg.getBoundingClientRect(); showTip(e.clientX || q.left + x + bw, e.clientY || q.top + y, b.tip()); };
      svg.append(h('g.bar', { tabindex: 0, 'aria-label': `${b.label}: ${yFmt(b.value)}`, onpointermove: show, onpointerleave: hideTip, onfocus: show, onblur: hideTip },
        h('rect', { x: M.left + slot * i, y: 0, width: slot, height: height - M.bottom, fill: 'transparent' }),
        h('path', { d, style: { fill: up ? 'var(--good-mark)' : 'var(--bad-mark)' } })));
      if ((shown.length - 1 - i) % every === 0) svg.append(h('text', { x: x + bw / 2, y: height - 6, 'text-anchor': 'middle' }, b.label));
    });
  });
}

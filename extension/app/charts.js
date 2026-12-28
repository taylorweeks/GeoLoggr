// Charts, drawn as SVG at the exact width of their card. Long histories are thinned to what the screen can show,
// so a chart of 10,000 games draws as fast as one of 500.
import { h, showTip, hideTip } from './ui.js';

const M = { top: 14, right: 14, bottom: 26, left: 48 };

export function ticks(lo, hi, count = 5) {
  const raw = (hi - lo) / count || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).reduce((a, b) => (Math.abs(Math.log(b / raw)) < Math.abs(Math.log(a / raw)) ? b : a));
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

// keeps the first, lowest, highest and last point of every pixel column
function thin(points, X, width) {
  if (points.length <= width * 2) return points;
  const out = [];
  for (let i = 0; i < points.length;) {
    const px = Math.floor(X(points[i].x));
    let lo = i, hi = i, j = i;
    for (; j < points.length && Math.floor(X(points[j].x)) === px; j++) { if (points[j].y < points[lo].y) lo = j; if (points[j].y > points[hi].y) hi = j; }
    for (const k of [...new Set([i, lo, hi, j - 1])].sort((a, b) => a - b)) out.push(points[k]);
    i = j;
  }
  return out;
}

// Redraws when the card changes width.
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

function yScale(svg, w, height, lo, hi, fmt, bottom = M.bottom) {
  const Y = (v) => height - bottom - (height - M.top - bottom) * (v - lo) / (hi - lo);
  for (const v of ticks(lo, hi, 5)) {
    svg.append(h('line.grid-line' + (v === 0 ? '.zero' : ''), { x1: M.left, x2: w - M.right, y1: Y(v), y2: Y(v) }),
      h('text', { x: M.left - 8, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
  }
  return Y;
}
const path = (pts, X, Y, get = (p) => p.y) => pts.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(get(p)).toFixed(1)).join('');

// series: [{ name, color, points: [{ x, y, lo?, hi? }] sorted by x, area?, band?, bands?, marks?, dash?, quiet? }]
//   area: wash under the line · band: wash between lo and hi · bands: [[low key, high key], …] several of them
//   marks: separate dots with lo–hi whiskers instead of a line · dash: dashed reference · quiet: no dot at the end
// xTicks(lo, hi, count) → [{ x, label }] · tip([{ series, point }]) → tooltip content · range: least y range to show
export function lineChart({ series, label, height = 260, yFmt, xTicks, tip, range = [], onpick }) {
  return mount(height, label, (svg, w) => {
    let x0 = Infinity, x1 = -Infinity, [y0 = Infinity, y1 = -Infinity] = range;
    for (const s of series) {
      const keys = ['y', ...(s.band || s.marks ? ['lo', 'hi'] : []), ...(s.bands || []).flat()];
      for (const p of s.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); for (const k of keys) { y0 = Math.min(y0, p[k]); y1 = Math.max(y1, p[k]); } }
    }
    const room = (y1 - y0 || 10) * 0.06, side = series.some((s) => s.marks) ? 18 : 0;
    y0 -= room; y1 += room;
    const X = (v) => M.left + side + (w - M.left - M.right - 2 * side) * (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0));
    const Y = yScale(svg, w, height, y0, y1, yFmt);
    for (const t of xTicks(x0, x1, Math.max(2, Math.floor(w / 130)))) svg.append(h('text', { x: Math.min(w - M.right - 14, Math.max(M.left + 14, X(t.x))), y: height - 6, 'text-anchor': 'middle' }, t.label));
    for (const s of series) {
      for (const [a, b] of s.bands || (s.band ? [['lo', 'hi']] : [])) {
        const back = s.points.slice().reverse();
        svg.append(h('path', { d: path(s.points, X, Y, (p) => p[b]) + path(back, X, Y, (p) => p[a]).replace('M', 'L') + 'Z', style: { fill: s.color, opacity: '.14' } }));
      }
      if (s.marks) {
        for (const p of s.points) svg.append(h('line', { x1: X(p.x), x2: X(p.x), y1: Y(p.lo), y2: Y(p.hi), style: { stroke: s.color, 'stroke-width': 2, opacity: '.45' } }), h('circle.dot', { cx: X(p.x), cy: Y(p.y), r: 5, style: { fill: s.color } }));
        continue;
      }
      const pts = thin(s.points, X, w), d = path(pts, X, Y);
      if (s.area && pts.length > 1) svg.append(h('path', { d: `${d}L${X(pts[pts.length - 1].x)} ${height - M.bottom}L${X(pts[0].x)} ${height - M.bottom}Z`, style: { fill: s.color, opacity: '.09' } }));
      svg.append(h('path.line' + (s.dash ? '.dash' : ''), { d, style: { stroke: s.color } }));
      if (!s.quiet && !s.dash) { const p = s.points[s.points.length - 1]; svg.append(h('circle.dot', { cx: X(p.x), cy: Y(p.y), r: 5, style: { fill: s.color } })); }
    }
    follow(svg, { series, X, Y, x0, x1, w, side, height, tip, onpick });
  });
}

// Pointer and arrow keys: snaps to the nearest point and shows every series there.
function follow(svg, { series, X, Y, x0, x1, w, side, height, tip, onpick }) {
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const cross = h('line.cross', { y1: M.top, y2: height - M.bottom, visibility: 'hidden' });
  const dots = series.map((s) => h('circle.dot', { r: 5, visibility: 'hidden', style: { fill: s.color } }));
  const last = (list, ok) => { let lo = 0, hi = list.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ok(list[m])) lo = m; else hi = m - 1; } return lo; };
  const upTo = (pts, x) => (!pts.length || pts[0].x > x ? null : pts[last(pts, (p) => p.x <= x)]);
  let at = xs.length - 1, picked = null, frame = 0;
  const show = (k, cy) => {
    at = k;
    const px = X(xs[k]), hits = [];
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    series.forEach((s, i) => {
      const p = upTo(s.points, xs[k]);
      dots[i].setAttribute('visibility', p ? 'visible' : 'hidden');
      if (p) { hits.push({ series: s, point: p }); dots[i].setAttribute('cx', px); dots[i].setAttribute('cy', Y(p.y)); }
    });
    picked = hits[0] && hits[0].point;
    const r = svg.getBoundingClientRect();
    showTip(r.left + px, cy ?? r.top + height / 2, tip(hits));
  };
  const hide = () => { cancelAnimationFrame(frame); cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); hideTip(); };
  const inner = w - M.left - M.right - 2 * side;
  svg.append(cross, ...dots, h('rect', { x: M.left, y: 0, width: Math.max(0, w - M.left - M.right), height, fill: 'transparent', tabindex: 0, style: { outline: 'none', cursor: onpick ? 'pointer' : 'default' },
    onpointermove: (e) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      const v = x0 + (e.clientX - svg.getBoundingClientRect().left - M.left - side) / inner * (x1 - x0), k = last(xs, (x) => x <= v);
      show(k + 1 < xs.length && xs[k + 1] - v < v - xs[k] ? k + 1 : k, e.clientY);
    }); },
    onpointerleave: hide, onblur: hide, onfocus: (e) => { if (e.target.matches(':focus-visible')) show(at); },
    onkeydown: (e) => { const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -25, PageDown: 25 }[e.key]; if (step) { e.preventDefault(); show(Math.max(0, Math.min(xs.length - 1, at + step))); } },
    onclick: () => picked && onpick && onpick(picked) }));
}

// 'Two or three bad rounds' → two lines of about the same length
function twoLines(label) {
  const words = label.split(' ');
  let cut = 1;
  for (let k = 1; k < words.length; k++) if (Math.max(words.slice(0, k).join(' ').length, words.slice(k).join(' ').length) < Math.max(words.slice(0, cut).join(' ').length, words.slice(cut).join(' ').length)) cut = k;
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')].filter(Boolean);
}

// Columns from zero. groups: [{ label, values: [{ v, color }], lo?, hi?, tip() }]. A few named groups get all their
// labels, on two lines if need be; long runs of labels thin out when they would touch.
export function columnChart({ groups, label, height = 230, yFmt }) {
  return mount(height, label, (svg, w) => {
    const inner = w - M.left - M.right, per = Math.max(...groups.map((g) => g.values.length));
    const shown = groups.slice(-Math.max(6, Math.floor(inner / (18 * per))));
    const all = shown.flatMap((g) => [...g.values.map((x) => x.v), g.lo ?? 0, g.hi ?? 0]);
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    const room = (hi - lo || 10) * 0.06;
    if (lo < 0) lo -= room; hi += room;
    const slot = inner / shown.length, bw = Math.min(24, (slot - 4) / per - 2), named = shown.length <= 6 && shown.some((g) => g.label.includes(' ') && g.label.length * 7 + 10 > slot);
    const every = named ? 1 : Math.ceil((Math.max(...shown.map((g) => g.label.length)) * 7 + 10) / slot), bottom = M.bottom + (named ? 15 : 0);
    const Y = yScale(svg, w, height, lo, hi, yFmt, bottom);
    shown.forEach((g, i) => {
      const left = M.left + slot * i + (slot - per * (bw + 2) + 2) / 2, z = Y(0);
      const show = (e) => { const q = svg.getBoundingClientRect(); showTip(e.clientX || q.left + left + bw, e.clientY || q.top + height / 2, g.tip()); };
      const el = h('g.bar', { tabindex: 0, 'aria-label': `${g.label}: ${g.values.map((x) => yFmt(x.v)).join(', ')}`, onpointermove: show, onpointerleave: hideTip, onfocus: show, onblur: hideTip },
        h('rect', { x: M.left + slot * i, y: 0, width: slot, height: height - bottom, fill: 'transparent' }));
      g.values.forEach(({ v, color }, k) => {
        const x = left + k * (bw + 2), y = Y(v), r = Math.min(4, Math.abs(y - z), bw / 2), t = v >= 0 ? r : -r;
        if (v) el.append(h('path', { d: `M${x} ${z}V${y + t}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y + t}V${z}Z`, style: { fill: color } }));
      });
      if (g.lo !== undefined) el.append(h('line.whisker', { x1: left + bw / 2, x2: left + bw / 2, y1: Y(g.lo), y2: Y(g.hi) }));
      svg.append(el);
      if ((shown.length - 1 - i) % every === 0) (named ? twoLines(g.label) : [g.label]).forEach((line, k) => svg.append(h('text', { x: M.left + slot * (i + 0.5), y: height - bottom + 20 + 15 * k, 'text-anchor': 'middle' }, line)));
    });
  });
}

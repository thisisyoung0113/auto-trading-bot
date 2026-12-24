import { C, price, money, surface } from './draw.js';

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

// A canvas that redraws itself and shows a reading under the pointer.
class Plot {
  constructor(plot) {
    this.tip = plot.querySelector('.tip');
    this.canvas = plot.querySelector('canvas');
    this.s = surface(this.canvas, () => this.last && this.draw(this.last));
    const move = e => { if (this.last) { this.x = e.offsetX; this.draw(this.last); } };
    this.canvas.addEventListener('pointermove', move); this.canvas.addEventListener('pointerdown', move);
    const out = () => { if (this.x != null) { this.x = null; this.tip.hidden = true; this.draw(this.last); } };
    // After a tap the reading stays until a tap elsewhere. A finger that starts to scroll cancels it.
    this.canvas.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') out(); });
    this.canvas.addEventListener('pointercancel', out); addEventListener('pointerdown', e => { if (e.target !== this.canvas) out(); });
  }
  say(x, text) {
    const { w } = this.s;
    this.tip.hidden = false; this.tip.textContent = text;
    this.tip.style.left = x > w / 2 ? 'auto' : `${x + 12}px`; this.tip.style.right = x > w / 2 ? `${w - x + 12}px` : 'auto';
  }
}

export class Candles extends Plot {
  // d: { coin, k, events, position }
  draw(d) {
    this.last = d;
    const { s } = this;
    if (!s.w || !s.visible) return;
    const g = s.begin(), { w, h } = s, { coin, k } = d;
    const right = 66, foot = 24, roof = 22, vol = h * .13, n = w < 460 ? 46 : 64;
    const from = Math.max(0, k - n + 1), slot = (w - right - 10) / n, X = i => 10 + (i - from + .5) * slot;
    // Scale to the candle bodies, with limited room for wicks, so one flash crash cannot flatten the rest.
    let lo = Infinity, hi = -Infinity, low = Infinity, high = 0, top = 0;
    for (let i = from; i <= k; i++) {
      if (coin.c[i] == null) continue;
      lo = Math.min(lo, coin.o[i], coin.c[i]); hi = Math.max(hi, coin.o[i], coin.c[i]);
      low = Math.min(low, coin.l[i]); high = Math.max(high, coin.h[i]); top = Math.max(top, coin.v[i]);
    }
    const room = (hi - lo) * .35; lo = Math.max(low, lo - room); hi = Math.min(high, hi + room);
    const reach = (hi - lo) * .45;
    for (const p of [d.position?.price, d.position?.level]) if (p && p > lo - reach && p < hi + reach) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    const pad = (hi - lo) * .12 || hi * .01; lo -= pad; hi += pad;
    const base = h - foot - vol - 8, Y = p => roof + (hi - p) / (hi - lo) * (base - roof);

    // grid and axes
    g.font = '11px "JetBrains Mono", monospace'; g.textBaseline = 'middle'; g.lineWidth = 1;
    for (let j = 0; j < 5; j++) {
      const p = hi - (hi - lo) * (j + .5) / 5, y = Math.round(Y(p)) + .5;
      g.strokeStyle = '#1c1c1f'; g.beginPath(); g.moveTo(10, y); g.lineTo(w - right, y); g.stroke();
      if (Math.abs(y - Y(coin.c[k])) > 16) { g.fillStyle = C.faint; g.textAlign = 'right'; g.fillText(price(p), w - 8, y); }
    }
    g.textAlign = 'center';
    const every = 12;
    for (let i = Math.ceil(from / every) * every; i <= k; i += every) {
      const x = X(i); if (x > 24 && x < w - right - 14) { g.fillStyle = C.dim; g.fillText(day.format((coin.t0 + i * coin.step) * 1000), x, h - 11); }
    }

    // averages, volume, candles
    g.save(); g.beginPath(); g.rect(0, 4, w - right, base + 2); g.clip();
    for (const [line, color] of [[coin.slow, '#8f8d84'], [coin.fast, '#d9d6c8']]) {
      g.strokeStyle = color; g.lineWidth = 1.2; g.beginPath();
      for (let i = from; i <= k; i++) if (line[i]) g.lineTo(X(i), Y(line[i]));
      g.stroke();
    }
    g.restore();
    const body = Math.max(2, slot * .68);
    for (let i = from; i <= k; i++) {
      if (coin.c[i] == null) continue;
      const up = coin.c[i] >= coin.o[i], x = X(i), a = Y(Math.max(coin.o[i], coin.c[i])), b = Y(Math.min(coin.o[i], coin.c[i]));
      g.fillStyle = up ? C.yellow : C.red;
      const tip = Math.max(4, Y(coin.h[i])); g.fillRect(x - .5, tip, 1, Math.min(base + 6, Y(coin.l[i])) - tip);
      g.fillRect(x - body / 2, a, body, Math.max(1, b - a));
      g.globalAlpha = .55; const v = coin.v[i] / top * vol; g.fillRect(x - body / 2, h - foot - v, body, v); g.globalAlpha = 1;
    }

    // entry and stop
    const level = (p, label, color) => {
      const y = Y(p); if (y < roof - 14 || y > base + 6) return;
      g.strokeStyle = color; g.setLineDash([4, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(10, y); g.lineTo(w - right, y); g.stroke(); g.setLineDash([]);
      g.font = '500 11px "JetBrains Mono", monospace'; g.textAlign = 'left';
      const t = `${label} ${price(p)}`, tw = g.measureText(t).width;
      g.fillStyle = '#111113e6'; g.fillRect(10, y - 9, tw + 10, 18); g.fillStyle = color; g.fillText(t, 15, y + .5);
    };
    if (d.position) { level(d.position.price, 'ENTRY', '#d8e07a'); level(d.position.level, 'STOP', '#ff7a80'); }

    // trades
    const used = [];
    const tag = (x, y, text, color, dir) => {
      g.font = '700 11px Inter, sans-serif'; g.textAlign = 'center';
      const half = g.measureText(text).width / 2 + 6; x = Math.max(half + 4, Math.min(w - right - half, x));
      while (used.some(r => Math.abs(r.x - x) < r.half + half + 2 && Math.abs(r.y - y) < 19)) y += dir * 19;
      y = Math.max(10, Math.min(base + 4, y)); used.push({ x, y, half });
      g.fillStyle = color; g.beginPath(); g.roundRect(x - half, y - 8.5, half * 2, 17, 4); g.fill();
      g.fillStyle = '#160f02'; g.fillText(text, x, y + .5);
    };
    for (const e of d.events) if (e.i >= from && e.i <= k) {
      if (e.kind === 'BUY') tag(X(e.i), Y(coin.l[e.i]) + 15, 'Buy', C.orange, 1);
      else tag(X(e.i), Y(coin.h[e.i]) - 15, `${e.kind === 'STOP' ? 'Stop' : 'Sell'} ${money(e.pnl)}`, e.pnl < 0 ? C.red : C.yellow, -1);
    }

    // latest price
    const c = coin.c[k], y = Y(c), rising = c >= coin.o[k];
    g.strokeStyle = rising ? '#f7dd3b66' : '#f2545b66'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(10, y); g.lineTo(w - right, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = rising ? C.yellow : C.red; g.beginPath(); g.roundRect(w - right + 3, y - 10, right - 5, 20, 4); g.fill();
    g.fillStyle = '#160f02'; g.font = '600 11.5px "JetBrains Mono", monospace'; g.textAlign = 'center'; g.fillText(price(c), w - right / 2, y + .5);

    // reading under the pointer
    if (this.x != null) {
      const i = Math.max(from, Math.min(k, from + Math.floor((this.x - 10) / slot))), x = X(i);
      g.strokeStyle = '#ffffff55'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, roof); g.lineTo(x, h - foot); g.stroke();
      this.say(x, `${full.format((coin.t0 + i * coin.step) * 1000)} UTC\nOpen   ${price(coin.o[i])}\nHigh   ${price(coin.h[i])}\nLow    ${price(coin.l[i])}\nClose  ${price(coin.c[i])}\nTraded $${Math.round(coin.v[i])}M`);
    }
  }
}

// Lines over time, for the real-money tab.
export class Lines extends Plot {
  // d: { span: [from, to], ticks: [{ x, text }], lines: [{ x, v, color, width, dash }], area: { x, low, high }, label: v => text,
  //      base: v, tags: [{ x, v, text, color }], marks: [{ x, v, text, color }], strip: [{ from, to, color }], tip: x => ({ x, text }) }
  // A tag without an x sits in the margin, level with its value.
  draw(d) {
    this.last = d;
    const { s } = this;
    if (!s.w || !s.visible) return;
    const g = s.begin(), { w, h } = s, left = 10, right = 58, roof = 16, foot = d.strip ? 40 : 28, [from, to] = d.span;
    const X = x => left + (x - from) / (to - from) * (w - left - right);
    let lo = Infinity, hi = -Infinity;
    for (const [x, v] of [...d.lines.map(l => [l.x, l.v]), ...(d.area ? [[d.area.x, d.area.low], [d.area.x, d.area.high]] : [])])
      v.forEach((y, i) => { if (y != null && x[i] >= from && x[i] <= to) { lo = Math.min(lo, y); hi = Math.max(hi, y); } });
    const pad = (hi - lo) * .07 || 1; lo -= pad; hi += pad;
    const Y = v => roof + (hi - v) / (hi - lo) * (h - foot - roof);

    // grid and axes
    g.textBaseline = 'middle'; g.lineWidth = 1; g.font = '11px "JetBrains Mono", monospace';
    const step = [.5, 1, 2, 5, 10, 20, 50, 100, 200].find(n => (hi - lo) / n <= 6) ?? 500, gutter = d.tags.filter(t => t.x == null || X(t.x) > w - right - 24).map(t => Y(t.v));
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      const y = Math.round(Y(v)) + .5; g.strokeStyle = '#1c1c1f'; g.beginPath(); g.moveTo(left, y); g.lineTo(w - right, y); g.stroke();
      if (gutter.every(t => Math.abs(t - y) > 16)) { g.fillStyle = C.faint; g.textAlign = 'right'; g.fillText(d.label(v), w - 8, y); }
    }
    g.textAlign = 'center'; g.fillStyle = C.dim;
    let edge = 0;                                                             // a label that would touch the one before it is left out
    for (const t of d.ticks) {
      const half = g.measureText(t.text).width / 2, x = Math.max(left + half, X(t.x));
      if (X(t.x) < left || x + half > w - right + 24 || x - half < edge) continue;
      g.fillText(t.text, x, h - 11); edge = x + half + 9;
    }
    for (const p of d.strip ?? []) { g.fillStyle = p.color; g.fillRect(X(p.from), h - foot + 6, Math.max(1, X(p.to) - X(p.from)), 7); }

    // range, base and lines
    g.save(); g.beginPath(); g.rect(left - 4, 0, w - left - right + 8, h - foot + 4); g.clip();
    if (d.area) {
      const { x, low, high } = d.area;
      g.fillStyle = '#f4f3ee12'; g.beginPath(); x.forEach((t, i) => { if (high[i] != null) g.lineTo(X(t), Y(high[i])); });
      for (let i = x.length - 1; i >= 0; i--) if (low[i] != null) g.lineTo(X(x[i]), Y(low[i]));
      g.fill();
    }
    if (d.base) { g.strokeStyle = '#55555c'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(left, Y(d.base)); g.lineTo(w - right, Y(d.base)); g.stroke(); g.setLineDash([]); }
    for (const l of d.lines) {
      g.strokeStyle = l.color; g.lineWidth = l.width; g.lineJoin = 'round'; g.setLineDash(l.dash ?? []); g.beginPath();
      l.v.forEach((v, i) => { if (v != null) g.lineTo(X(l.x[i]), Y(v)); });
      g.stroke(); g.setLineDash([]);
    }
    g.restore();

    const box = (x, y, text, color, align) => {
      g.font = '600 11.5px "JetBrains Mono", monospace';
      const tw = g.measureText(text).width + 12; x = Math.max(left, Math.min(w - tw - 2, align === 'center' ? x - tw / 2 : x));
      g.fillStyle = color; g.beginPath(); g.roundRect(x, y - 10, tw, 20, 4); g.fill();
      g.fillStyle = '#160f02'; g.textAlign = 'left'; g.fillText(text, x + 6, y + .5);
    };
    for (const m of d.marks ?? []) {
      const x = X(m.x), y = Y(m.v), up = y > roof + 40 ? -1 : 1;
      g.strokeStyle = m.color; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + up * 20); g.stroke();
      g.fillStyle = m.color; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
      box(x, y + up * 28, m.text, m.color, 'center');
    }
    for (const t of d.tags) {
      const y = Math.max(12, Math.min(h - foot, Y(t.v)));
      if (t.x != null) { g.fillStyle = t.color; g.strokeStyle = C.panel; g.lineWidth = 2; g.beginPath(); g.arc(X(t.x), Y(t.v), 5, 0, 7); g.fill(); g.stroke(); }
      if (t.text) box(t.x == null ? w - right + 3 : X(t.x) + 11, y, t.text, t.color);
    }

    // reading under the pointer
    if (this.x != null) {
      const at = d.tip(Math.max(from, Math.min(to, from + (this.x - left) / (w - left - right) * (to - from)))), x = X(at.x);
      g.strokeStyle = '#ffffff55'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, roof); g.lineTo(x, h - foot); g.stroke();
      this.say(x, at.text);
    }
  }
}

export class Profit {
  constructor(canvas) { this.s = surface(canvas, () => this.last && this.draw(...this.last)); }
  draw(desk, btc, base, upto) {
    this.last = [desk, btc, base, upto];
    const { s } = this; if (!s.w || !s.visible) return;
    const g = s.begin(), { w, h } = s, n = desk.length, step = Math.max(1, Math.ceil(n / w));
    let lo = base * .985, hi = base * 1.015;
    for (let i = 0; i <= upto; i += step) { lo = Math.min(lo, desk[i], btc[i]); hi = Math.max(hi, desk[i], btc[i]); }
    const X = i => 16 + i / Math.max(1, n - 1) * (w - 32), Y = v => 8 + (hi - v) / (hi - lo) * (h - 16);
    g.strokeStyle = '#33333a'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(16, Y(base)); g.lineTo(w - 16, Y(base)); g.stroke(); g.setLineDash([]);
    for (const [a, color, width] of [[btc, '#8f8e88', 1.5], [desk, C.yellow, 2]]) {
      g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.beginPath();
      for (let i = 0; i <= upto; i += step) g.lineTo(X(i), Y(a[i]));
      g.lineTo(X(upto), Y(a[upto])); g.stroke();
      g.fillStyle = color; g.beginPath(); g.arc(X(upto), Y(a[upto]), 3.5, 0, 7); g.fill();
    }
  }
}

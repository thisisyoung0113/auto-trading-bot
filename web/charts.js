import { C, price, money, surface } from './draw.js';

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

export class Candles {
  constructor(plot) {
    this.tip = plot.querySelector('.tip');
    this.canvas = plot.querySelector('canvas');
    this.s = surface(this.canvas, () => this.last && this.draw(this.last));
    const move = e => { this.x = e.offsetX; this.last && this.draw(this.last); };
    this.canvas.addEventListener('pointermove', move); this.canvas.addEventListener('pointerdown', move);
    this.canvas.addEventListener('pointerleave', () => { this.x = null; this.tip.hidden = true; this.last && this.draw(this.last); });
  }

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
      this.tip.hidden = false;
      this.tip.textContent = `${full.format((coin.t0 + i * coin.step) * 1000)} UTC\nOpen   ${price(coin.o[i])}\nHigh   ${price(coin.h[i])}\nLow    ${price(coin.l[i])}\nClose  ${price(coin.c[i])}\nTraded $${Math.round(coin.v[i])}M`;
      this.tip.style.left = x > w / 2 ? 'auto' : `${x + 12}px`; this.tip.style.right = x > w / 2 ? `${w - x + 12}px` : 'auto';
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

// The radar. Everything on it is a reading from the engine:
//   coins on the outside    profit so far; a white dot means a position is open
//   blocks on the ring      closed trades, next to their coin (yellow won, red lost)
//   twelve icons inside     the checks for the coin in focus (bright passes, red fails)
import { C, COLORS, TAU, head, money, sprite, surface } from './draw.js';

const ICONS = {
  TREND: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  MOMENTUM: 'M6 13l6-6 6 6M6 19l6-6 6 6',
  BREAKOUT: 'M3 13h5M16 13h5M12 21V4M7 9l5-5 5 5',
  VOLUME: 'M5 20v-6M10 20V9M15 20v-8M20 20V4',
  LIQUIDITY: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  VOLATILITY: 'M2 12h4l3-8 5 16 3-8h5',
  STRETCH: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
  MARKET: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  DATA: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  COST: 'M19 5L5 19M7.5 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM16.5 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  EXPOSURE: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  'LOSS LIMIT': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
};
const TINT = { signal: C.yellow, safety: C.orange, risk: C.ink };
const BEAMS = [{ color: C.yellow, turn: .95 }, { color: C.orange, turn: .62 }, { color: '#ffffff', turn: .78 }];
const ZOOM = 1.07;                 // the wheel fills the square up to its outermost labels
const near = (a, b) => Math.abs(((a - b) % TAU + TAU * 1.5) % TAU - Math.PI);

export class Scanner {
  constructor(canvas, pick) {
    this.s = surface(canvas, s => this.prepare(s));
    this.outer = 0; this.inner = 0; this.arcs = 0; this.link = 0;
    this.beams = [0, 2.2, 4.3];
    this.now = 0; this.heat = Array(12).fill(0); this.held = 0;
    this.paths = Object.fromEntries(Object.entries(ICONS).map(([k, d]) => [k, new Path2D(d)]));
    canvas.addEventListener('click', e => {
      const x = e.offsetX - this.s.w / 2, y = e.offsetY - this.s.h / 2, u = this.s.w / 100 * ZOOM;
      const hit = (list, r) => list?.map(p => ({ p, d: Math.hypot(p.x - x, p.y - y) })).filter(o => o.d < r).sort((a, b) => a.d - b.d)[0]?.p;
      const coin = hit(this.spots, Math.max(24, 7 * u)), check = hit(this.icons, Math.max(16, 4.5 * u));
      if (coin) pick(coin.symbol);
      else if (check) { this.now = check.j; this.held = 4; this.heat[check.j] = 1; }
    });
  }

  prepare({ w, dpr }) {
    const u = w / 100 * ZOOM;
    if (!u || this.made === w * dpr) return;
    this.made = w * dpr;
    this.back = sprite(33 * u, dpr, g => {
      const glow = g.createRadialGradient(0, 0, 8 * u, 0, 0, 29 * u);
      glow.addColorStop(0, '#2b2410'); glow.addColorStop(.55, '#171410'); glow.addColorStop(1, '#0e0e0f');
      g.fillStyle = glow; g.beginPath(); g.arc(0, 0, 29 * u, 0, TAU); g.fill();
      g.strokeStyle = '#1e1b13'; g.lineWidth = 3.2 * u; g.beginPath(); g.arc(0, 0, 31 * u, 0, TAU); g.stroke();
      g.lineWidth = 1;
      for (const [r, c] of [[29.3, '#3a3420'], [32.7, '#3a3420'], [26.4, '#24211a'], [16.2, '#2b2718']]) {
        g.strokeStyle = c; g.beginPath(); g.arc(0, 0, r * u, 0, TAU); g.stroke();
      }
    });
    this.ticks = sprite(33 * u, dpr, g => {
      g.strokeStyle = '#4a4327'; g.lineWidth = 1;
      for (let i = 0; i < 72; i++) {
        const a = i * TAU / 72, r = i % 8 ? 32 : 30;
        g.beginPath(); g.moveTo(Math.cos(a) * r * u, Math.sin(a) * r * u); g.lineTo(Math.cos(a) * 32.7 * u, Math.sin(a) * 32.7 * u); g.stroke();
      }
    });
    this.wedges = BEAMS.map(({ color }) => sprite(29.5 * u, dpr, g => {
      const R = 28.6 * u, r = 12.6 * u, spread = .72;
      let fill = color + '22';
      if (g.createConicGradient) {
        fill = g.createConicGradient(-spread, 0, 0);
        fill.addColorStop(0, color + '00'); fill.addColorStop(spread / TAU, color + '5c'); fill.addColorStop(spread / TAU + .0005, color + '00');
      }
      g.fillStyle = fill; g.beginPath(); g.arc(0, 0, R, -spread, 0); g.arc(0, 0, r, 0, -spread, true); g.fill();
      g.strokeStyle = color; g.lineWidth = 1.4; g.beginPath(); g.moveTo(r, 0); g.lineTo(R, 0); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(R, 0, .65 * u, 0, TAU); g.fill();
    }));
    this.core = sprite(16 * u, dpr, g => {
      const halo = g.createRadialGradient(0, 0, 9 * u, 0, 0, 16 * u);
      halo.addColorStop(0, '#f7dd3b66'); halo.addColorStop(1, '#f7dd3b00');
      g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 16 * u, 0, TAU); g.fill();
      g.fillStyle = '#050505'; g.beginPath(); g.arc(0, 0, 10.4 * u, 0, TAU); g.fill();
      g.strokeStyle = '#b9a42c'; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, 12.4 * u, 0, TAU); g.stroke();
    });
  }

  // v: { coins: [{symbol, pnl, open}], focus, mask, trades: {symbol: [won, ...]}, checks }
  draw(dt, v) {
    const { s } = this, u = s.w / 100 * ZOOM;
    if (!s.visible || !this.back) return;
    this.outer += dt * .085; this.inner -= dt * .07; this.arcs += dt * .5; this.link -= dt * 26;
    const g = s.begin(), W = s.w, at = (r, a) => [Math.cos(a) * r * u, Math.sin(a) * r * u];
    g.translate(W / 2, s.h / 2);
    const stamp = (img, a = 0) => { g.save(); g.rotate(a); g.drawImage(img, -img.reach, -img.reach, img.reach * 2, img.reach * 2); g.restore(); };
    stamp(this.back); stamp(this.ticks, this.outer);

    // closed trades
    const n = v.coins.length, sector = TAU / n;
    g.lineWidth = 2.2 * u;
    v.coins.forEach((c, i) => {
      const won = v.trades[c.symbol] || [], wide = Math.min(.05, .56 / Math.max(1, won.length)), mid = this.outer + i * sector;
      won.forEach((w, j) => {
        const a = mid + (j - (won.length - 1) / 2) * wide;
        g.strokeStyle = w ? C.yellow : C.red;
        g.beginPath(); g.arc(0, 0, 31 * u, a - wide * .38, a + wide * .38); g.stroke();
      });
    });

    // beams, and the checks they pass over
    BEAMS.forEach((b, i) => { this.beams[i] += dt * b.turn; stamp(this.wedges[i], this.beams[i]); });
    g.lineWidth = 1.2; g.strokeStyle = '#cfc79a';
    for (const [r, off, len] of [[26.4, 0, .7], [26.4, 3.4, .5], [16.2, 1.4, .9], [16.2, 4.4, .5]]) {
      const a = this.arcs * (r > 20 ? 1 : -1.3) + off;
      g.beginPath(); g.arc(0, 0, r * u, a, a + len); g.stroke();
      const [x, y] = at(r, a + len); g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, .5 * u, 0, TAU); g.fill();
    }
    this.held = Math.max(0, this.held - dt);
    this.icons = v.checks.map((c, j) => {
      const a = this.inner + j * TAU / 12, [x, y] = at(21.4, a), ok = v.mask >> j & 1;
      this.beams.forEach((b, i) => { if (near(b, a) < .09) { this.heat[j] = 1; if (!i && !this.held) this.now = j; } });
      const h = this.heat[j] = Math.max(0, this.heat[j] - dt * 1.1), size = 3.4 * u * (1 + h * .16);
      const color = ok ? TINT[c.group] : '#d0535a';
      g.fillStyle = ok ? '#17150f' : '#1f1112'; g.strokeStyle = color;
      g.globalAlpha = 1; g.beginPath(); g.arc(x, y, size, 0, TAU); g.fill();
      g.globalAlpha = .22 + h * .78; g.lineWidth = 1 + h; g.stroke();
      g.globalAlpha = ok ? .8 + h * .2 : .75 + h * .25;
      g.save(); g.translate(x, y); g.scale(size / 19, size / 19); g.translate(-12, -12);
      g.lineWidth = 1.9; g.lineCap = g.lineJoin = 'round'; g.stroke(this.paths[c.name]); g.restore();
      g.globalAlpha = 1;
      return { x, y, j };
    });

    // line from the desk to the coin in focus
    const k = v.coins.findIndex(c => c.symbol === v.focus), fa = this.outer + k * sector;
    g.strokeStyle = '#ffffff88'; g.lineWidth = 1.2; g.setLineDash([5, 5]); g.lineDashOffset = this.link;
    g.beginPath(); g.moveTo(...at(12.4, fa)); g.lineTo(...at(33, fa)); g.stroke(); g.setLineDash([]);

    // coins
    this.pulse = ((this.pulse || 0) + dt * .8) % 1;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    this.spots = v.coins.map((c, i) => {
      const a = this.outer + i * sector, [x, y] = at(38.2, a), R = Math.max(15.5, 4.5 * u);
      if (c.symbol === v.focus) {
        g.strokeStyle = COLORS[c.symbol]; g.lineWidth = 1.5;
        for (const p of [this.pulse, (this.pulse + .5) % 1]) { g.globalAlpha = (1 - p) * .8; g.beginPath(); g.arc(x, y, R * (1 + p * .55), 0, TAU); g.stroke(); }
        g.globalAlpha = 1;
      }
      g.fillStyle = COLORS[c.symbol]; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
      g.fillStyle = '#1a1206'; g.font = `700 ${R * (c.symbol.length > 3 ? .56 : .66)}px Inter, sans-serif`; g.fillText(c.symbol, x, y + .5);
      if (c.open) {
        g.fillStyle = '#fff'; g.strokeStyle = C.panel; g.lineWidth = 2;
        g.beginPath(); g.arc(x + R * .74, y - R * .74, R * .27, 0, TAU); g.fill(); g.stroke();
      }
      if (c.pnl !== null) {
        // Below the coin on the lower side, above it on the upper side; it fades while changing over.
        const size = Math.max(11.5, 2.1 * u), side = Math.max(-1, Math.min(1, (Math.sin(a) + .3) / .12));
        g.font = `600 ${size}px "JetBrains Mono", monospace`; g.globalAlpha = Math.abs(side);
        g.fillStyle = c.pnl < 0 ? '#ff7a80' : C.yellow;
        g.fillText(money(c.pnl, true, 0), x, y + Math.sign(side) * (R + size * .95)); g.globalAlpha = 1;
      }
      return { x, y, symbol: c.symbol };
    });

    // the desk itself, watching the coin in focus
    stamp(this.core);
    this.blink = ((this.blink || 0) + dt) % 3.7;
    head(g, 0, 1.2 * u, 5.4 * u, C.yellow, [Math.cos(fa), Math.sin(fa)], this.blink < .13);
  }
}

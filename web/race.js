// Nine robots run in order of score: the leader on the right is ranked first.
// A sign is picked up by the coin it belongs to; a triangle is a blocked signal.
import { C, COLORS, head, surface } from './draw.js';

const SIGN = { BUY: C.mint, SELL: C.yellow, LOST: C.red };

export class Race {
  constructor(canvas) { this.s = surface(canvas); this.runners = {}; this.things = []; this.bits = []; this.road = 0; this.wait = 1; }

  add(kind, symbol, text) {
    if (!this.w || this.things.filter(t => t.x > this.w * .72).length > 2) return;
    const last = Math.max(this.w, ...this.things.map(t => t.x));
    this.things.push({ kind, symbol, text, x: last + 70 });
  }

  draw(dt, order) {
    const { s } = this;
    if (!s.visible || !s.w) return;
    // drawn for a strip 132 px high, then scaled to the space there is
    const g = s.begin(), z = Math.max(.9, Math.min(s.h / 132, s.w / 400)), w = s.w / z, h = s.h / z, floor = h - 24, speed = Math.min(230, w * .42);
    g.scale(z, z); this.w = w;
    this.road = (this.road + dt * speed) % 4000;

    // corridor
    g.fillStyle = '#0d0d0f'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1d1d21'; g.lineWidth = 2;
    for (let x = -(this.road * .3 % 120); x < w + 120; x += 120) {
      g.beginPath(); for (let j = 0; j < 3; j++) { const q = x + 40 + j * 9; g.moveTo(q, h * .36); g.lineTo(q + 6, h * .36 + 8); g.lineTo(q, h * .36 + 16); } g.stroke();
      g.fillStyle = '#c9b430'; g.fillRect(x, 6, 62, 2.5); g.fillStyle = '#f7dd3b12'; g.fillRect(x - 6, 8.5, 74, 9);
    }
    g.fillStyle = '#17171a'; g.fillRect(0, floor, w, h - floor);
    g.fillStyle = '#8b8a84'; g.fillRect(0, floor, w, 1.5);
    g.fillStyle = '#5d5532'; for (let x = -(this.road % 64); x < w; x += 64) g.fillRect(x, floor + 11, 26, 2.5);

    // things coming towards the runners
    this.wait -= dt;
    if (this.wait < 0) { this.wait = 2.2; if (!this.things.some(t => t.x > w * .8)) this.things.push({ kind: 'CONE', x: w + 30 }); }
    for (const t of this.things) {
      t.x -= dt * speed;
      if (t.kind === 'BLOCK' || t.kind === 'CONE') {
        const r = t.kind === 'BLOCK' ? 10 : 7;
        g.fillStyle = t.kind === 'BLOCK' ? C.yellow : '#6a6549';
        g.beginPath(); g.moveTo(t.x - r, floor); g.lineTo(t.x, floor - r * 1.75); g.lineTo(t.x + r, floor); g.fill();
        if (t.kind === 'BLOCK') { g.fillStyle = '#171302'; g.fillRect(t.x - 1, floor - 12, 2, 6); g.fillRect(t.x - 1, floor - 4.5, 2, 2); }
      } else {
        const color = SIGN[t.kind];
        g.font = '700 11px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        const half = g.measureText(t.text).width / 2 + 6;
        g.fillStyle = color + '2e'; g.beginPath(); g.roundRect(t.x - half - 3, floor - 101, half * 2 + 6, 23, 7); g.fill();
        g.fillStyle = color; g.beginPath(); g.roundRect(t.x - half, floor - 98, half * 2, 17, 4); g.fill();
        g.fillStyle = '#0b1a13'; g.fillText(t.text, t.x, floor - 89);
      }
    }

    // runners
    const n = order.length, gap = (w - 44) / n;
    const field = order.map((symbol, rank) => {
      const goal = w - 26 - gap * (rank + .35);
      const r = this.runners[symbol] ||= { x: goal, step: rank * 1.3 };
      r.x += (goal - r.x) * Math.min(1, dt * 3); r.step += dt * 13;
      let up = 0;
      for (const t of this.things) {
        const d = Math.abs(t.x - r.x), mine = t.symbol === symbol && t.kind !== 'BLOCK';
        if (t.kind === 'BLOCK' || t.kind === 'CONE' || mine) up = Math.max(up, 1 - (d / 46) ** 2);
        if (mine && d < 14) {
          t.done = true;
          for (let i = 0; i < 9; i++) this.bits.push({ x: t.x, y: floor - 89, vx: Math.cos(i * .7) * 70, vy: Math.sin(i * .7) * 70, life: .6, color: SIGN[t.kind] });
        }
      }
      return { symbol, x: r.x, y: floor - 1 - Math.max(0, up) * 26, step: r.step, air: up > .1 };
    });
    for (const r of field) this.runner(g, r.x, r.y, r.step, r.air, COLORS[r.symbol]);
    // Names go last. When two runners pass each other, one name moves up a line.
    g.fillStyle = C.ink; g.font = '600 10.5px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    let left;
    for (const r of field.sort((a, b) => a.x - b.x)) {
      r.name = r.y - 50;
      if (left && r.x - left.x < 33 && Math.abs(r.name - left.name) < 11) r.name = left.name - 11;
      g.fillText(r.symbol, r.x + 3, r.name); left = r;
    }
    this.things = this.things.filter(t => !t.done && t.x > -40);
    this.bits = this.bits.filter(b => (b.life -= dt) > 0);
    for (const b of this.bits) { b.x += b.vx * dt; b.y += b.vy * dt; g.globalAlpha = b.life / .6; g.fillStyle = b.color; g.fillRect(b.x - 1.5, b.y - 1.5, 3, 3); }
    g.globalAlpha = 1;
  }

  runner(g, x, y, step, air, color) {
    const hip = [x - 1, y - 15], neck = [x + 3, y - 27];
    g.strokeStyle = '#efeee8'; g.lineWidth = 2; g.lineCap = g.lineJoin = 'round';
    const limb = (from, a1, l1, a2, l2) => {
      const mid = [from[0] + Math.sin(a1) * l1, from[1] + Math.cos(a1) * l1], end = [mid[0] + Math.sin(a2) * l2, mid[1] + Math.cos(a2) * l2];
      g.beginPath(); g.moveTo(...from); g.lineTo(...mid); g.lineTo(...end); g.stroke(); return end;
    };
    g.beginPath(); g.moveTo(...hip); g.lineTo(...neck); g.stroke();
    for (const p of [0, Math.PI]) {
      const f = air ? (p ? -.9 : .9) : Math.sin(step + p), bend = air ? .8 : .35 + .75 * Math.max(0, Math.cos(step + p));
      const foot = limb(hip, f * .85, 8, f * .85 - bend, 8);
      g.strokeStyle = C.yellow; g.beginPath(); g.moveTo(...foot); g.lineTo(foot[0] + 3.5, foot[1] - .5); g.stroke(); g.strokeStyle = '#efeee8';
      limb([neck[0], neck[1] + 3], -f * .8, 6, -f * .8 + 1.1, 6);
    }
    g.strokeStyle = '#ffffff30'; g.lineWidth = 1.5;
    for (const o of [0, 5]) { g.beginPath(); g.moveTo(x - 24 + o, y - 34 + o); g.lineTo(x - 13 + o * .4, y - 34 + o); g.stroke(); }
    head(g, x + 4, y - 35, 7.4, color, [.8, 0]);
  }
}

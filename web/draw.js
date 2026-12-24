// Shared helpers: page elements, canvas sizing, colours, and the robot.

export const $ = id => document.getElementById(id);
export const put = (el, v) => { if (el.textContent !== String(v)) el.textContent = v; };
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const badge = (s, color = COLORS[s]) => { const b = el('span', 'badge', s.slice(0, 2)); b.ariaHidden = 'true'; b.style.background = color; return b; };
export const sign = v => (v < 0 ? 'down' : 'up');

export const COLORS = {
  BTC: '#f7a823', ETH: '#f3e9b8', SOL: '#f0675a', XRP: '#e9c46a', DOGE: '#f7dd3b',
  ADA: '#f28c5a', LINK: '#d9a441', AVAX: '#ef5b64', LTC: '#cfcbbe',
};
export const C = { yellow: '#f7dd3b', orange: '#f5a52a', red: '#f2545b', mint: '#5eeab5', ink: '#f4f3ee', dim: '#a9a8a1', faint: '#85847e', line: '#29292d', panel: '#111113' };
export const TAU = Math.PI * 2;

// Keeps a canvas sharp and remembers its size, so drawing never forces a layout.
export function surface(canvas, changed) {
  const s = { canvas, ctx: canvas.getContext('2d'), w: 0, h: 0, visible: true };
  const resize = new ResizeObserver(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    s.dpr = dpr; s.w = canvas.clientWidth; s.h = canvas.clientHeight;
    canvas.width = Math.round(s.w * dpr); canvas.height = Math.round(s.h * dpr);
    if (changed) changed(s);
  });
  resize.observe(canvas);
  // Nothing is drawn while a canvas is off screen; it is brought up to date when it returns.
  new IntersectionObserver(e => { s.visible = e[e.length - 1].isIntersecting; if (s.visible && changed && s.w) changed(s); }, { rootMargin: '80px' }).observe(canvas);
  s.begin = () => { s.ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0); s.ctx.clearRect(0, 0, s.w, s.h); return s.ctx; };
  return s;
}

// A picture prepared once and stamped every frame. `radius` is how far it reaches.
export function sprite(radius, dpr, paint) {
  const c = document.createElement('canvas'), size = radius * 2;
  c.reach = radius;
  c.width = c.height = Math.ceil(size * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr); g.translate(size / 2, size / 2);
  paint(g);
  return c;
}

// The desk's own mark: a robot head. `look` is -1..1 on each axis.
export function head(g, x, y, r, color, look = [0, 0], blink = false) {
  g.save(); g.translate(x, y);
  g.fillStyle = color; g.strokeStyle = color; g.lineWidth = r * .16; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, -r * .8); g.lineTo(0, -r * 1.2); g.stroke();
  g.beginPath(); g.arc(0, -r * 1.28, r * .17, 0, TAU); g.fill();
  g.fillRect(-r * 1.2, -r * .28, r * .3, r * .56); g.fillRect(r * .9, -r * .28, r * .3, r * .56);
  g.beginPath(); g.roundRect(-r, -r * .84, r * 2, r * 1.68, r * .46); g.fill();
  g.fillStyle = '#0d0d0e';
  g.beginPath(); g.roundRect(-r * .74, -r * .44, r * 1.48, r * .88, r * .38); g.fill();
  g.fillStyle = color;
  for (const side of [-1, 1]) {
    g.beginPath();
    g.ellipse(side * r * .33 + look[0] * r * .13, look[1] * r * .12, r * .15, blink ? r * .03 : r * .2, 0, 0, TAU);
    g.fill();
  }
  g.restore();
}

export const price = p => p >= 1000 ? Math.round(p).toLocaleString('en-US') : p >= 100 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p.toFixed(4);
export const money = (v, sign = true, cents = 2) => (v < 0 ? '−' : sign && v > 0 ? '+' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents });
export const percent = (v, digits = 1) => (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v * 100).toFixed(digits) + '%';

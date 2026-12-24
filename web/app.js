// The replay and the paper account are a pure view: `at(k)` works out the account at candle k from the
// engine's own event list, and everything on screen is drawn from that. The real-money tab is in live.js.
import { $, badge, el, head, money, percent, price, put, sign } from './draw.js';
import { Scanner } from './scanner.js';
import { Race } from './race.js';
import { Candles, Profit } from './charts.js';
import * as real from './live.js';

const utc = o => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o });
const asDay = utc({ month: 'short', day: 'numeric', year: 'numeric' }), asClock = utc({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const asStamp = utc({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ICON = { play: 'M7 4l13 8-13 8z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z', again: 'M12 5V1L6 6l6 5V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z' };
const SPEEDS = [['1 day/s', 6], ['1 week/s', 42], ['1 month/s', 182]];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, small = matchMedia('(max-width: 999px)');

let coins, symbols, step, account, checks;          // loaded data
let k = 0, pos = 0, playing = false, quiet = false, speed = 1, hold = 0;
let pin = null, focus = 'BTC', other = 'ETH', focusSince = 0, now;

// ---- loading ---------------------------------------------------------------
async function load(name, progress) {
  const r = await fetch(`data/${name}.json`, { cache: 'no-cache' });
  if (!r.ok) throw Error(`data/${name}.json: ${r.status}`);
  if (!progress || !r.body) return r.json();
  const parts = [], reader = r.body.getReader(); let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); size += value.length; progress(size); }
  return JSON.parse(await new Blob(parts).text());
}

function average(a, n) {
  const out = Array(a.length).fill(null); let sum = 0;
  for (let i = 0; i < a.length; i++) { sum += a[i]; if (i >= n) sum -= a[i - n]; if (i >= n - 1) out[i] = sum / n; }
  return out;
}

function setAccount(data) {
  account = data; checks = data.checks;
  let peak = data.start_balance, worst = 0;
  account.drop = data.equity.map(v => { peak = Math.max(peak, v); return worst = Math.min(worst, v / peak - 1); });
  account.end = account.start + data.equity.length - 1;
  put($('opened'), 'START ' + money(data.start_balance, false, 0));
  $('player').hidden = data.equity.length < 2;
  $('seek').min = account.start; $('seek').max = account.end;
  for (const id of ['signals', 'trades']) $(id).dataset.n = '';
}

// ---- the account at candle k -----------------------------------------------
function at(k) {
  const a = { open: new Map(), pnl: {}, won: {}, wins: 0, losses: 0, fees: 0, bought: 0, blocked: 0, signals: [], trades: [], last: null };
  for (const e of account.events) {
    if (e.i > k) break;
    a.fees += e.fee || 0;
    if (e.kind === 'BUY') { a.open.set(e.symbol, e); a.bought++; } else if (e.kind === 'BLOCK') a.blocked++;
    else {
      a.open.delete(e.symbol); a.last = e; a.pnl[e.symbol] = (a.pnl[e.symbol] || 0) + e.pnl;
      (a.won[e.symbol] ||= []).push(e.pnl > 0); e.pnl > 0 ? a.wins++ : a.losses++;
    }
    if (e.kind === 'BUY' || e.kind === 'BLOCK') a.signals.push(e);
    if (e.kind !== 'BLOCK') a.trades.push(e);
  }
  a.i = Math.min(k, account.end) - account.start;
  a.balance = account.equity[a.i];
  a.order = [...symbols].sort((x, y) => (coins[y].score[k] ?? -1) - (coins[x].score[k] ?? -1));
  return a;
}

// The stop the engine had set at candle k.
function stopNow(buy, k) {
  const [from, stops] = account.stops[buy.symbol].find(([from, stops]) => k >= from && k < from + stops.length);
  return stops[k - from];
}

// ---- choosing what to look at ----------------------------------------------
const live = () => tab() === 'paper' && k === account.end;
function look(time) {
  const recent = now.signals.concat(now.trades).filter(e => k - e.i < 5).sort((a, b) => a.i - b.i || (a.kind === 'BLOCK' ? -1 : 1)).pop();
  if (pin) focus = pin;
  else if (recent && time - focusSince > 500) { if (focus !== recent.symbol) focusSince = time; focus = recent.symbol; }
  // Move on to the next coin while playing, and on the paper account's newest candle. A paused replay stays put.
  else if (playing ? time - focusSince > 2600 : live() && time - focusSince > 7000) { focus = now.order[(now.order.indexOf(focus) + 1) % now.order.length]; focusSince = time; }
  const wanted = [...now.open.keys()].reverse().concat(now.order).filter(s => s !== focus);
  if (other === focus || !(now.open.has(other) || !now.open.size) || !other) other = wanted[0];
}

// ---- drawing the page ------------------------------------------------------
const rows = {};
let order = [], ordered = 0;          // the table changes places at most every 0.7 s, so moving rows can settle
function buildRows() {
  for (const s of symbols) {
    const b = el('button', 'row'); b.dataset.s = s;
    for (const text of [s, '', '', '', '']) b.append(el('span', '', text));
    b.insertAdjacentHTML('beforeend', '<span><svg viewBox="0 0 90 24" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg></span>');
    b.onclick = () => setPin(s);
    $('rows').append(b); rows[s] = { b, cells: [...b.children], line: b.querySelector('polyline') };
  }
}

function drawRanks() {
  if (dirty || performance.now() - ordered > 700) { order = now.order; ordered = performance.now(); }
  order.forEach((s, r) => {
    const { b, cells, line } = rows[s], c = coins[s], up = c.change[k] >= 0;
    b.style.setProperty('--r', r); b.classList.toggle('focus', s === focus); b.setAttribute('aria-pressed', s === pin);
    put(cells[1], percent(c.change[k] ?? 0)); cells[1].className = up ? 'up' : 'down';
    put(cells[2], (c.volume[k] ?? 0).toFixed(2) + '×'); put(cells[3], Math.round((c.buyers[k] ?? 0) * 100) + '%');
    put(cells[4], (c.score[k] ?? 0).toFixed(2)); cells[4].className = c.score[k] >= .6 ? 'up' : '';
    const seg = c.c.slice(Math.max(0, k - 29), k + 1), lo = Math.min(...seg), hi = Math.max(...seg);
    line.setAttribute('points', seg.map((v, i) => `${(i / (seg.length - 1) * 90).toFixed(1)},${(21 - (v - lo) / (hi - lo || 1) * 18).toFixed(1)}`).join(' '));
    line.setAttribute('stroke', seg.at(-1) >= seg[0] ? '#f7dd3b' : '#f2545b');
  });
  put($('rank-coin'), focus); put($('rank-of'), `RANK ${order.indexOf(focus) + 1} / ${symbols.length}`); put($('rank-price'), '$' + price(coins[focus].c[k]));
}

function drawChecks() {
  const mask = maskOf(focus), list = $('checks');
  if (!list.children.length) for (const c of checks) list.append(el('li', '', c.name));
  let pass = 0, first = null;
  checks.forEach((c, j) => { const ok = mask >> j & 1; pass += ok; if (!ok && first === null) first = j; list.children[j].className = (ok ? 'ok' : '') + (j === scanner.now ? ' lit' : ''); });
  const held = now.open.has(focus);
  $('why').replaceChildren(el('b', '', focus), ` passes ${pass} of 12` + (held ? '. Already held.' : pass === 12 ? '. It buys next.' : '. It needs all 12.'));
  const c = checks[scanner.now];
  put($('check-now'), c.name); $('check-now').className = c.group === 'signal' ? 'up' : c.group === 'safety' ? 'warm' : '';
  const bars = $('check-bars'); if (!bars.children.length) for (const s of symbols) bars.append(el('i'));
  symbols.forEach((s, i) => { bars.children[i].className = maskOf(s) >> scanner.now & 1 ? 'on' : ''; });
  return checks[first]?.why;
}
const maskOf = s => account.masks[s][now.i];

function drawChartHead(box, s) {
  const h = box.querySelector('h2'), c = coins[s], held = now.open.has(s);
  if (h.dataset.s !== s) {
    h.dataset.s = s; h.replaceChildren(badge(s), `${s}/USDT`, el('span', 'every', '4h'), el('span', 'p'), el('span', 'state'), el('b', 'move'));
    box.querySelector('canvas').setAttribute('aria-label', `${s} price, four-hour candles`);
  }
  put(h.querySelector('.p'), price(c.c[k]));
  const state = h.querySelector('.state'); put(state, held ? 'HOLDING' : 'FLAT'); state.className = 'state' + (held ? ' held' : '');
  const m = h.querySelector('.move'); put(m, percent(c.change[k] ?? 0, 2)); m.className = 'move ' + sign(c.change[k]);
}
function drawChart(chart, s) {
  const b = now.open.get(s);
  chart.draw({ coin: coins[s], k, events: account.events.filter(e => e.symbol === s && e.kind !== 'BLOCK'), position: b && { price: b.price, level: stopNow(b, k) } });
}

function drawVerdict(blockedBy) {
  const fresh = now.signals.concat(now.trades).filter(e => e.symbol === focus && k - e.i < 4).pop(), held = now.open.get(focus);
  let kind, why;
  if (fresh) { kind = fresh.kind; why = fresh.why; }
  else if (held) { kind = 'HOLD'; why = 'holding until the trailing stop is hit'; }
  else { kind = 'WAIT'; why = blockedBy || 'all checks pass'; }
  put($('plate'), kind); $('plate').className = 'plate ' + (fresh?.pnl < 0 ? 'LOST' : kind); put($('verdict-why'), why);
  if ($('verdict-coin').dataset.s !== focus) { $('verdict-coin').dataset.s = focus; $('verdict-coin').replaceChildren(badge(focus), focus); }
  put($('open-count'), `${now.open.size} / ${account.max_positions}`);
  const list = [...now.open.values()].map(b => {
    const p = coins[b.symbol].c[k], stop = stopNow(b, k), gain = p / b.price - 1, li = el('li'), bar = el('div', 'track'), fill = el('i');
    fill.style.width = Math.max(3, Math.min(100, (p - stop) / p / .3 * 100)) + '%'; bar.append(fill);
    li.append(el('b', '', b.symbol), el('span', sign(gain), percent(gain)), el('span', 'faint', `${Math.round(b.size * 100)}% size`), bar);
    li.title = `Bought at ${price(b.price)}, stop at ${price(stop)}. The bar shows the distance to the stop.`; return li;
  });
  $('positions').replaceChildren(...(list.length ? list : [el('li', 'none', 'None. The account is all cash.')]));
}

function drawLog(id, list, none) {
  const ol = $(id), key = list.length + '/' + (list.at(-1)?.i ?? '');
  if (ol.dataset.n === key) return;
  ol.dataset.n = key;
  ol.replaceChildren(...(list.length ? list.slice(-60).reverse().map(e => {
    const li = el('li'), b = el('button', e.pnl < 0 ? 'LOST' : e.kind);
    b.append(el('time', '', asStamp.format(e.t * 1000)), el('span', 'tag', e.kind), badge(e.symbol), el('b', '', e.symbol),
      e.kind === 'BUY' ? el('span', 'side', `size ${Math.round(e.size * 100)}%`) : e.kind === 'BLOCK' ? el('span', 'side', 'skip') : el('span', 'side ' + sign(e.pnl), money(e.pnl)),
      el('span', 'reason', '↳ ' + e.why));
    b.onclick = () => {
      play(false); pin = e.symbol; go(Math.min(account.end, e.i + 6));
      $('chart-a').scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });      // on a phone the chart is further up
    };
    li.append(b); return li;
  }) : [el('li', 'empty', none)]));
  ol.scrollTop = 0;
}

function drawCoins() {
  const all = Object.entries(now.pnl).sort((a, b) => b[1] - a[1]), top = Math.max(1, ...all.map(x => Math.abs(x[1])));
  const pick = all.length > 4 ? [...all.slice(0, 2), ...all.slice(-2)] : all;
  $('by-coin').replaceChildren(...(pick.length ? pick.map(([s, v]) => {
    const li = el('li'), t = el('div', 'track'), i = el('i', v < 0 ? 'neg' : ''); i.style.width = Math.abs(v) / top * 100 + '%'; t.append(i);
    li.append(badge(s), s, el('span', sign(v), money(v)), t); return li;
  }) : [el('li', 'empty', 'No closed trades yet.')]));
}

function drawPage() {
  now = at(k);
  const t = (coins.BTC.t0 + (k + 1) * step) * 1000, net = now.balance - account.start_balance, closed = now.wins + now.losses, f = coins[now.order[0]].score[k];
  put($('day'), asDay.format(t)); put($('clock'), asClock.format(t) + ' UTC');
  put($('balance'), money(now.balance, false)); put($('last'), now.last ? money(now.last.pnl) : ''); $('last').className = sign(now.last?.pnl);
  put($('tally'), `Net ${money(net)} · ${closed} trades · ${now.wins}W ${now.losses}L`);
  const read = (now.i + 1) * symbols.length;
  put($('k-candles'), read.toLocaleString('en-US')); put($('k-checks'), (read * 12).toLocaleString('en-US'));
  put($('k-bought'), now.bought); put($('k-blocked'), now.blocked); put($('k-top'), (f ?? 0).toFixed(2));
  put($('state').lastChild, playing ? (quiet ? 'quiet, skipping' : 'scanning') : live() ? 'scanning' : 'paused');
  drawRanks(); drawVerdict(drawChecks());
  drawChartHead($('chart-a'), focus); drawChartHead($('chart-b'), other);
  put($('n-signals'), now.signals.length + ' SIGNALS'); put($('n-trades'), now.trades.length + ' ORDERS');
  drawLog('signals', now.signals, 'No coin has raised a signal yet.'); drawLog('trades', now.trades, 'No trades yet.');
  drawCoins();
  put($('s-win'), closed ? Math.round(now.wins / closed * 100) + '%' : '—'); put($('s-drop'), percent(account.drop[now.i])); put($('s-cost'), money(now.fees, false));
  put($('s-net'), 'Desk ' + money(net, true, 0)); put($('s-btc'), 'Holding BTC ' + money(account.hold_btc[now.i] - account.start_balance, true, 0)); put($('s-count'), closed + ' closed');
  $('seek').value = k; $('seek').style.setProperty('--p', (k - account.start) / Math.max(1, account.end - account.start) * 100 + '%');
  $('seek').setAttribute('aria-valuetext', asDay.format(t)); put($('seek-day'), asDay.format(t));
}

function drawEvidence(e) {
  const pc = (v, s = true) => (v < 0 ? '−' : s ? '+' : '') + Math.abs(Math.round(v * 100)) + '%', years = p => `${p.from.slice(0, 4)}–${+p.to.slice(0, 4) - (p.to.slice(5) === '01-01' ? 1 : 0)}`;
  const span = Math.max(...[e.research, e.holdout].flatMap(p => [Math.abs(p.desk.return), Math.abs(p.btc.return)]));
  const card = (p, title, sub) => {
    const box = el('div');
    box.append(el('h3', '', title), el('p', '', sub));
    for (const [name, m, cls] of [['Desk', p.desk, ''], ['Holding BTC', p.btc, 'btc']]) {
      // one scale for all four bars; losses run left of the zero line
      const row = el('div', 'bar'), line = el('div', m.return < 0 ? 'loss' : ''), i = el('i', cls); i.style.width = Math.abs(m.return) / span * 54 + '%';
      line.append(i, el('span', '', pc(m.return))); row.append(el('b', '', name), line, el('small', '', `worst drop ${pc(m.worst_drop)}`));
      box.append(row);
    }
    return box;
  };
  const luck = el('div');
  luck.append(el('h3', '', 'Skill or luck?'), el('p', '', `${e.experiments} tests were run and logged.`), el('div', 'big', Math.round(e.skill * 100) + '%'), el('p', '', 'chance that the 2021–2024 result is more than the best of many lucky tries. The usual bar is 95%.'));
  $('evidence').append(card(e.research, years(e.research), 'The rules were chosen on these years.'), card(e.holdout, years(e.holdout), 'The rules were frozen before seeing these.'), luck);
}

// ---- moving through time ---------------------------------------------------
function go(to) { k = pos = to; now = at(k); dirty = true; icon(); }
function setPin(s) { pin = pin === s ? null : s; focusSince = performance.now(); dirty = true; }
function icon() {
  const name = playing ? 'pause' : k >= account.end ? 'again' : 'play';
  if ($('play').dataset.i === name) return;
  $('play').dataset.i = name; $('play').innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
  $('play').setAttribute('aria-label', { play: 'Play', pause: 'Pause', again: 'Replay from the start' }[name]);
}
function play(on) { if (on && k >= account.end) { pin = null; go(account.start); } playing = on; dirty = true; icon(); }

let dirty = true, last = performance.now(), drawn = 0, painted = 0, scanner, race, chartA, chartB, profit;
function advance(dt, time) {
  if (!playing || time < hold) return;
  const next = account.events.find(e => e.i > k);
  quiet = !now.open.size && (next ? next.i : account.end) - k > 12;          // nothing happens for days: skip ahead
  pos += dt * SPEEDS[speed][1] * (quiet ? 6 : 1);
  let to = Math.min(account.end, Math.floor(pos));
  for (const e of account.events) {
    if (e.i <= k) continue;
    if (e.i > to) break;
    race.add(e.pnl < 0 ? 'LOST' : e.kind, e.symbol, e.kind === 'BUY' ? e.symbol : e.pnl ? money(e.pnl, true, 0) : '');
    if (e.kind !== 'BLOCK') { to = pos = e.i; hold = time + 420; }          // stop on this candle long enough to be seen
  }
  if (to !== k) { k = to; now = at(k); moved = true; }
  if (k >= account.end) play(false);
}
let moved = false, running = false;
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function frame(time) {
  if (tab() === 'live') { running = false; return; }
  const dt = Math.min(.1, (time - last) / 1000); last = time;
  advance(dt, time);
  if (dirty || time - drawn > 125) {
    const before = focus + other; look(time);
    if (dirty || moved || before !== focus + other || !calm) drawPage();
    drawChart(chartA, focus); drawChart(chartB, other);
    profit.draw(account.equity, account.hold_btc, account.start_balance, now.i);
    dirty = moved = false; drawn = time;
  } else if (moved) { drawChart(chartA, focus); drawChart(chartB, other); }
  // The radar and the race run at 60 frames a second on a desktop, 30 on a phone to spare its battery.
  if (time - painted < (small.matches ? 28 : 0)) return requestAnimationFrame(frame);
  const still = calm ? 0 : Math.min(.1, (time - painted) / 1000); painted = time;
  scanner.draw(still, { coins: symbols.map(s => ({ symbol: s, pnl: now.pnl[s] ?? null, open: now.open.has(s) })), focus, mask: maskOf(focus), trades: now.won, checks });
  race.draw(still, now.order);
  requestAnimationFrame(frame);
}

// ---- the three tabs --------------------------------------------------------
const TABS = ['live', 'replay', 'paper'];
let book = null, desk = null;          // settings of the real-money tab, which only a private copy of the page has; the desk, once started
function tab() { const t = location.hash.slice(1); return TABS.includes(t) && (book || t !== 'live') ? t : book ? 'live' : 'replay'; }

async function show() {
  const name = tab(), isReal = name === 'live';
  for (const t of TABS) t === name ? $('tab-' + t).setAttribute('aria-current', 'page') : $('tab-' + t).removeAttribute('aria-current');
  $('real').hidden = !isReal; $('desk').hidden = isReal; document.body.classList.toggle('real', isReal);
  put($('desk-name'), isReal ? 'Real Money' : 'Paper Desk'); put($('simulated'), isReal ? 'REAL MONEY' : 'SIMULATED');
  playing = false; $('player').hidden = true;
  if (isReal) return real.open();
  real.close();
  for (const id of ['balance', 'day']) put($(id), id === 'day' ? 'Loading' : '—');          // never the other tab's numbers
  for (const id of ['last', 'tally', 'clock', 'opened']) put($(id), id === 'tally' ? '\u00a0' : '');
  try {
    const [data] = await Promise.all([load(name), desk ||= startDesk().catch(e => { desk = null; throw e; })]);
    if (name !== tab()) return;                       // another tab was pressed while this one loaded
    setAccount(data); pin = null;
    go(name === 'replay' && !calm ? account.start : account.end);
    const [since, until] = [account.start, account.end].map(i => (coins.BTC.t0 + (i + 1) * step) * 1000);
    put($('note'), name === 'replay' ? 'Real prices, simulated trades. The rules were frozen before this period was looked at.'
      : account.events.some(e => e.kind === 'BUY') ? `Running forward since ${asDay.format(since)}. Prices through ${asStamp.format(until)} UTC.`
      : `Opened ${asDay.format(since)}. Prices through ${asStamp.format(until)} UTC. Nothing has passed all 12 checks yet.`);
    if (name === 'replay' && !calm) play(true); icon(); wake();
  } catch (e) {
    console.error(e);
    put($('note'), 'The dashboard could not start: ' + e.message + '. Run “python -m desk update” first.');
  }
}

// Two megabytes of prices, read once and only when a tab needs them.
async function startDesk() {
  const list = await load('candles', n => { if (tab() !== 'live') put($('note'), `Loading prices… ${(n / 1e6).toFixed(1)} MB`); });
  coins = Object.fromEntries(list.map(c => [c.symbol, c])); symbols = list.map(c => c.symbol); step = list[0].step;
  for (const c of list) {
    c.c.forEach((v, i) => { if (v === null) c.o[i] = c.h[i] = c.l[i] = c.c[i] = c.c[i - 1]; });       // a missing candle is drawn flat
    c.slow = average(c.c, 120); c.fast = average(c.c, 30);
  }
  scanner = new Scanner($('radar'), setPin); race = new Race($('race'));
  chartA = new Candles($('chart-a')); chartB = new Candles($('chart-b')); profit = new Profit($('profit'));
  buildRows(); load('evidence').then(drawEvidence);
  $('play').onclick = () => play(!playing);
  $('speed').onclick = () => { speed = (speed + 1) % 3; put($('speed'), SPEEDS[speed][0]); };
  $('seek').oninput = e => go(+e.target.value);
  addEventListener('keydown', e => { if (e.code === 'Space' && tab() !== 'live' && !/^(BUTTON|INPUT|A|OL)$/.test(e.target.tagName)) { e.preventDefault(); play(!playing); } });
  setInterval(async () => { if (tab() === 'paper' && !document.hidden) { const p = await load('paper').catch(() => null); if (p && p.equity.length !== account.equity.length) location.reload(); } }, 300000);
}

head($('logo').getContext('2d'), 64, 72, 33, '#f7dd3b', [.4, 0]);
book = await load('live').catch(() => null);
if (book) { real.prepare(book); $('tab-live').hidden = false; }
addEventListener('hashchange', show);
show();

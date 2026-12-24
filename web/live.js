// The real-money tab. The account itself comes straight from Robinhood while the page is open, through the
// viewer's own connector and only with tools that read. data/live.json adds what Robinhood cannot tell:
// the money put in, when the weekly check runs, older S&P 500 closes, and how the rule did in the past.
import { $, C, badge, el, head, money, percent, put, sign, surface } from './draw.js';
import { Lines } from './charts.js';
import { BAND, PART, filled, monday, newYork, nextCheck, read, reading, time, worth } from './rule.js';

const SERVER = 'Robinhood MCP', GRANT = 'mcp:' + SERVER, INDEX = 'SPY', MINUTE = 6e4, DAY = 864e5;
const HELD = ['#35353a', '#75681f', C.yellow];                  // none, one or both parts in the 2x fund
const ny = o => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o });
const asClock = ny({ hour: 'numeric', minute: '2-digit' }), asDate = ny({ month: 'short', day: 'numeric', year: 'numeric' });
const asStamp = ny({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), asWeekday = ny({ weekday: 'long' });
const calendar = o => { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }); return day => f.format(new Date(day + 'T00:00Z')); };
const dayName = calendar({ weekday: 'short', month: 'short', day: 'numeric' }), dayFull = calendar({ month: 'short', day: 'numeric', year: 'numeric' });
const dayShort = calendar({ month: 'short', day: 'numeric' }), asMonth = calendar({ month: 'short' }), monthName = day => (day.slice(5, 7) === '01' ? day.slice(0, 4) : asMonth(day));
const when = t => (newYork(t).day === newYork(Date.now()).day ? asClock : asStamp).format(t);

// ---- reading Robinhood -----------------------------------------------------
const account = () => ({ account_number: number });
const bars = kind => () => ({ symbols: symbols(), start_time: [book.spy.days.at(-1), newYork(book.flows[0].t).day].sort()[0], interval: 'day', adjustment_type: kind });
const READS = {
  portfolio: { tool: 'get_portfolio', input: account, every: MINUTE },
  quotes: { tool: 'get_equity_quotes', input: () => ({ symbols: symbols() }), every: MINUTE },
  positions: { tool: 'get_equity_positions', input: account, every: 2 * MINUTE },
  orders: { tool: 'get_equity_orders', input: () => ({ ...account(), created_at_gte: book.flows[0].t.slice(0, 10) }), every: 2 * MINUTE },
  split: { tool: 'get_equity_historicals', input: bars('split'), every: 60 * MINUTE },
  all: { tool: 'get_equity_historicals', input: bars('all'), every: 60 * MINUTE },
};
// Codes that mean "not allowed to see this": what was shown is taken off the page, and only the viewer can fix it.
const SETTINGS = 'In Claude, open Settings, then Connectors';
const DENIED = {
  needs_reauth: `Robinhood has signed Claude out. ${SETTINGS}, and reconnect “${SERVER}”.`,
  server_not_connected: `“${SERVER}” is not connected in Claude. ${SETTINGS}, and connect it.`,
  server_not_found: `“${SERVER}” is not connected in Claude. ${SETTINGS}, and connect it.`,
  selection_required: `Claude has more than one connector called “${SERVER}”. Pick the one to use when it asks.`,
  blocked_by_policy: `Claude does not let this page use “${SERVER}”.`,
  not_in_manifest: `This page is not allowed to read your Robinhood account. Press Try again, and switch “${SERVER}” on. If nothing changes, reload the page.`,
  approval_required: 'Reading Robinhood needs your approval. Press Try again, and choose Allow.',
};
const NOWHERE = ['not_granted', 'capability_disabled', 'capability_removed', 'held_export', 'user_changed'];
const OUTSIDE = 'This tab reads the account through Claude. Open the page in the Claude app or on claude.ai, signed in as the account’s owner.';

let book, mcp = null, access = null, number = null, shown = false, seen = [], problem = '', asksAt = 0, asking;
const got = {}, lost = {}, stops = {}, retried = {};
const symbols = () => [...new Set([INDEX, book.core, book.double, ...seen])];

function watch(name) {
  stops[name]?.();
  const { tool, input, every } = READS[name];
  stops[name] = mcp.watchTool(SERVER, tool, input(), e => (e.type === 'data' ? take(name, e.result) : fail(name, e.error)),
    { cache: { staleTime: every / 2, gcTime: DAY }, refetchInterval: every });
}
function ask(name) {
  return mcp.callTool(SERVER, READS[name].tool, READS[name].input(), { cache: { refresh: true, gcTime: DAY } }).then(r => take(name, r), e => fail(name, e));
}
function take(name, result) {
  const data = result.payload?.data;
  if (!data) return fail(name, { code: 'tool_error', message: 'an answer this page does not understand' });
  got[name] = { data, at: result.cache?.storedAt ?? Date.now() }; delete lost[name]; retried[name] = false;
  // A fund this page did not expect needs its prices too.
  const more = (name === 'positions' ? data.positions : name === 'orders' ? data.orders : []).map(x => x.symbol).filter(s => !symbols().includes(s));
  if (more.length) { seen = [...new Set([...seen, ...more])]; for (const n of ['quotes', 'split', 'all']) watch(n); }
  render();
}
function fail(name, error) {
  lost[name] = error;
  if (DENIED[error.code] || NOWHERE.includes(error.code)) delete got[name];
  else if (error.retryable && !retried[name]) { retried[name] = true; setTimeout(() => shown && ask(name), error.retryAfterMs ?? 2000 + Math.random() * 3000); }
  render();
}

async function connect(again = true) {
  problem = '';
  render();
  if (!mcp) {
    const waiting = setTimeout(() => { if (!mcp) { problem = OUTSIDE; render(); } }, 15000);
    [mcp, access] = await Promise.all(['mcp', 'permissions'].map(async name => await window.claude?.use?.(name).catch(() => null) ?? null));
    clearTimeout(waiting);
    if (!mcp) { problem = OUTSIDE; return render(); }
    problem = '';
  }
  try {
    const { payload } = await mcp.callTool(SERVER, 'get_accounts', {}, { cache: { staleTime: DAY, gcTime: 7 * DAY } });
    const mine = payload.data.accounts.find(a => a.agentic_allowed && a.account_number.endsWith(book.account));
    if (!mine) problem = `The Robinhood login connected to Claude does not have the account this tab follows (••••${book.account}).`;
    else { number = mine.account_number; for (const name in READS) if (shown) watch(name); }
  } catch (e) {
    // Claude's question can also be closed without an answer. It asks again at the first call after a pause.
    if (e.retryable && await access?.state(GRANT).catch(() => null) === 'prompt') { asksAt = Date.now() + (e.retryAfterMs ?? 0); problem = 'This page may not read your Robinhood account yet. Press Try again, and choose Allow when Claude asks.'; }
    else if (e.retryable && again) return setTimeout(() => shown && connect(false), e.retryAfterMs ?? 2000 + Math.random() * 3000);
    else problem = explain(e);
  }
  render();
}
async function retry() {
  if (number && !problem) return Object.keys(lost).forEach(name => ask(name).then(() => shown && !lost[name] && watch(name)));
  if (asksAt > Date.now()) { problem = 'Claude will ask again within half a minute. Choose Allow then.'; render(); clearTimeout(asking); asking = setTimeout(() => shown && connect(), asksAt - Date.now()); return; }
  // After Decline, Claude does not ask any more: the way back is its own panel.
  if (await access?.state(GRANT).catch(() => null) === 'denied') await access.manage().catch(() => {});
  connect();
}
const explain = e => (NOWHERE.includes(e.code) ? OUTSIDE : DENIED[e.code] ?? (e.code === 'tool_error' ? `Robinhood refused: ${e.message.replace(/\.$/, '')}.` : 'Robinhood did not answer. Try again in a minute.'));

// ---- what the answers say --------------------------------------------------
function latest() {
  return Object.fromEntries((got.quotes?.data.results ?? []).filter(r => r.quote).map(({ symbol, quote: q }) => {
    const regular = time(q.venue_last_trade_time), other = time(q.venue_last_non_reg_trade_time) || 0;
    return [symbol, { now: +(other > regular ? q.last_non_reg_trade_price : q.last_trade_price), at: Math.max(regular, other), before: +(q.adjusted_previous_close ?? q.previous_close), beforeDay: q.previous_close_date, last: +q.last_trade_price, lastDay: newYork(regular).day }];
  }));
}
const closes = name => Object.fromEntries((got[name]?.data.results ?? []).map(r => [r.symbol, Object.fromEntries(r.bars.filter(b => !b.interpolated).map(b => [b.begins_at.slice(0, 10), +b.close_price]))]));

function trend(prices, split) {
  const all = new Map(book.spy.days.map((d, i) => [d, book.spy.close[i]])), q = prices[INDEX];
  for (const d in split[INDEX]) all.set(d, split[INDEX][d]);
  const last = [...all.keys()].sort().at(-1);
  if (q && q.lastDay > last) all.set(q.lastDay, q.last);                      // today so far, until its close is in
  const days = [...all.keys()].sort(), close = days.map(d => all.get(d));
  return { days, close, readings: read(close), gapDays: q ? (Date.parse(q.lastDay) - Date.parse(last)) / DAY : 0 };
}

// ---- drawing ---------------------------------------------------------------
let gauge, growth, line, queued = false, dial = null;
const render = () => { if (shown && !queued) { queued = true; requestAnimationFrame(() => { queued = false; if (shown) draw(); }); } };

function draw() {
  const prices = latest(), split = closes('split'), all = closes('all'), core = prices[book.core];
  const orders = got.orders?.data.orders, trades = orders && filled(orders, split), known = core && trades?.every(t => prices[t.symbol]);
  const near = got.portfolio && got.quotes && Math.abs(got.portfolio.at - got.quotes.at) < 10 * MINUTE;
  const total = got.portfolio ? +got.portfolio.data.total_value : null, at = Math.max(0, ...Object.values(prices).map(p => p.at));
  const sum = known && worth({ flows: book.flows, core: book.core, trades, split, all, prices, total: near ? total : undefined, now: at });
  drawTop(total ?? sum?.points?.at(-1).value, sum, at);
  drawHoldings(prices, sum);
  const t = trend(prices, split);
  drawRule(t, prices, total); drawTrend(t, trades); drawGrowth(sum); drawOrders(orders, trades);
}

function drawTop(total, sum, at) {
  put($('day'), at ? asDate.format(at) : 'Real account'); put($('clock'), at ? asClock.format(at) + ' ET' : '');
  put($('balance'), total == null ? '—' : money(total, false));
  put($('last'), sum ? `${money(sum.today)} ${newYork(Date.now()).day === newYork(at).day ? 'today' : 'on ' + asWeekday.format(at)}` : ''); $('last').className = sign(sum?.today);
  put($('tally'), sum ? `Net ${money(sum.gain)} · all in the S&P 500 ${money(sum.alone)}` : '\u00a0');
  put($('opened'), 'PUT IN ' + money(sum?.put ?? book.flows.reduce((s, f) => s + f.amount, 0), false, 0));

  const failed = Object.keys(lost), read = Object.values(got).map(g => g.at), blocked = problem || (failed.length === Object.keys(READS).length ? explain(lost[failed[0]]) : '');
  put($('notice-text'), blocked); $('notice').hidden = !blocked; document.body.classList.toggle('blocked', !!blocked);
  put($('note'), blocked ? 'Not connected to Robinhood.'
    : !read.length ? 'Reading your Robinhood account. If Claude asks, choose Allow.'
    : failed.length ? `${explain(lost[failed[0]])} Showing what was read at ${when(Math.min(...read))}.`
    : `Read from Robinhood at ${when(got.quotes?.at ?? Math.max(...read))}. This page can look, not trade.`);
  document.body.classList.toggle('fresh', !blocked && !failed.length && read.length > 0);
}

const missing = name => (lost[name] ? 'Robinhood did not send this. The page keeps trying.' : problem ? 'Nothing to show yet.' : 'Reading…');

function drawHoldings(prices, sum) {
  const own = got.positions?.data.positions, p = got.portfolio?.data;
  if (!own || !p || !got.quotes) { $('split').replaceChildren(); $('holdings').replaceChildren(el('li', 'empty', missing(['positions', 'portfolio', 'quotes'].find(n => !got[n])))); put($('put'), ''); return; }
  const role = { [book.core]: ['S&P 500 fund, always held', C.yellow], [book.double]: ['2× S&P 500 fund, held only in an uptrend', C.orange] };
  const rank = s => (s === book.core ? 0 : s === book.double ? 1 : 2);
  const list = own.filter(x => +x.quantity).map(x => {
    const shares = +x.quantity, each = +x.average_buy_price, now = prices[x.symbol]?.now, value = shares * (now ?? each), [about, color] = role[x.symbol] ?? ['', '#cfcbbe'];
    return { name: x.symbol, about, color, value, gain: now && each ? shares * (now - each) : null, share: now / each - 1, detail: `${shares.toFixed(4)} shares at ${now ? money(now, false) : '—'}, paid ${money(each, false)}` };
  }).sort((a, b) => rank(a.name) - rank(b.name));
  const cash = +p.cash, rest = p.total_value - p.equity_value - cash;
  if (Math.abs(rest) >= .01) list.push({ name: 'Other', about: 'Options, crypto or funds', color: '#cfcbbe', value: rest });
  if (cash >= .005) list.push({ name: 'Cash', about: 'Not invested', color: '#6d6c67', value: cash });
  const whole = list.reduce((s, x) => s + x.value, 0) || 1;
  put($('put'), sum ? `${money(sum.put, false)} PUT IN` : '');
  $('split').replaceChildren(...list.map(x => { const i = el('i', '', x.value / whole * $('split').clientWidth > 70 ? `${x.name} ${Math.round(x.value / whole * 100)}%` : ''); i.style.cssText = `flex: ${Math.max(.01, x.value / whole)} 1 0; background: ${x.color}`; return i; }));
  $('holdings').replaceChildren(...list.map(x => {
    const li = el('li'), b = badge(x.name === 'Cash' ? '$' : x.name, x.color);
    li.append(b, el('b', '', x.name), el('span', 'value', money(x.value, false)), el('span', 'about', x.about),
      x.gain == null ? el('span', 'gain') : el('span', 'gain ' + sign(x.gain), `${money(x.gain)} (${percent(x.share, 2)})`));
    if (x.detail) li.append(el('span', 'detail', x.detail));
    return li;
  }));
  if (sum?.moved) $('holdings').append(el('li', 'empty', `${money(Math.abs(sum.moved), false)} ${sum.moved > 0 ? 'came into' : 'left'} the account since the last update. It is counted as money ${sum.moved > 0 ? 'put in' : 'taken out'}, not as a gain or a loss.`));
}

function drawRule(t, prices, total) {
  if (!prices[INDEX] || t.gapDays > 5) {
    dial = null; if (gauge.w) gauge.begin();
    $('rule-now').replaceChildren(prices[INDEX] ? `Waiting for S&P 500 prices after ${dayFull(t.days.at(-2))}.` : missing('quotes'));
    return $('rule-parts').replaceChildren(), $('rule-next').replaceChildren();
  }
  const now = t.readings.at(-1), check = nextCheck(book.check), today = newYork(Date.now()).day, over = Date.parse(monday(check)) - Date.parse(today) <= 2 * DAY;
  const rule = reading(t.days, t.readings, check), [hour, minute] = book.check.time.split(':').map(Number), when = `${dayName(check)}, ${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'} ET`;
  const { average } = now, level = v => v.toFixed(1);
  dial = { gap: now.gap, average, b: rule.b }; drawGauge();
  $('rule-now').replaceChildren('The S&P 500 is ', el('b', '', `${Math.abs(now.gap * 100).toFixed(1)}% ${now.gap < 0 ? 'below' : 'above'}`), ` its 200-day average.`);
  const row = (name, on, text) => { const li = el('li'); li.append(el('b', '', name), el('span', 'chip' + (on ? ' on' : ''), on ? 'HOLD' : 'CASH'), el('span', '', text)); return li; };
  $('rule-parts').replaceChildren(
    row('Part A', rule.a, rule.a ? `Sells if a week ends below ${level(average)}.` : `Buys if a week ends above ${level(average)}.`),
    row('Part B', rule.b, rule.b ? `Sells after a day closes below ${level(average * (1 - BAND))}.` : `Buys after a day closes above ${level(average * (1 + BAND))}.`));

  const own = got.positions?.data.positions, lead = `Next check: ${when}.`;
  let what = '';
  if (own && total && prices[book.double]) {
    const value = own.filter(p => p.symbol === book.double).reduce((s, p) => s + p.quantity * prices[book.double].now, 0);
    const held = Math.min(2, Math.round(value / total / PART)), want = rule.a + rule.b, about = v => `about ${money(v, false, 0)}`;
    const act = want === held ? 'nothing' : want > held ? `buys ${about(Math.min(+got.portfolio.data.cash, (want - held) * PART * total))} of ${book.double}`
      : `sells ${want ? 'half of the' : 'all'} ${book.double}, ${about(value * (held - want) / held)}`;
    what = over ? ` It ${act === 'nothing' ? 'has nothing to trade' : act}.` : ` If the week ends like this, it ${act === 'nothing' ? 'has nothing to trade' : act}.`;
  }
  $('rule-next').replaceChildren(el('b', '', lead), what);
}

// Where the S&P 500 stands between the lines that make the rule trade. The robot is the price.
function drawGauge() {
  if (!dial || !gauge.w || !gauge.visible) return;
  const g = gauge.begin(), { w } = gauge, { gap, average, b } = dial, wide = Math.max(.05, Math.abs(gap) + .006), left = 16, y = 98;
  // The two middle zones keep their width, so their labels never touch; the outer ones stretch as far as the price has gone.
  const X = v => left + (w - 2 * left) * (Math.abs(v) <= BAND ? .5 + v / BAND * .2 : v > 0 ? .7 + (v - BAND) / (wide - BAND) * .3 : .3 + (v + BAND) / (wide - BAND) * .3), zones = [[-wide, -BAND, 0], [-BAND, 0, +b], [0, BAND, 1 + b], [BAND, wide, 2]];
  g.textBaseline = 'middle'; g.font = '13px Inter, sans-serif'; g.fillStyle = C.dim; g.textAlign = 'left'; g.fillText('How much of the 2× fund to hold', left, 12);
  g.textAlign = 'center';
  zones.forEach(([from, to, parts], i) => {
    const x = X(from) + (i ? 1 : 0), width = X(to) - X(from) - (i ? 1 : 0) - (i < 3 ? 1 : 0);
    g.fillStyle = HELD[parts]; g.beginPath(); g.roundRect(x, y, width, 24, [i ? 0 : 6, i < 3 ? 0 : 6, i < 3 ? 0 : 6, i ? 0 : 6]); g.fill();
    g.fillStyle = parts === 2 ? '#171302' : C.ink; g.font = '500 12px Inter, sans-serif'; g.fillText(['none', 'one part', 'both'][parts], x + width / 2, y + 12.5);
  });
  for (const [v, name] of [[-BAND, '−2%'], [0, 'average'], [BAND, '+2%']]) {
    g.font = '500 12px "JetBrains Mono", monospace'; g.fillStyle = C.ink; g.fillText((average * (1 + v)).toFixed(1), X(v), y + 38);
    g.font = '12px "JetBrains Mono", monospace'; g.fillStyle = C.dim; g.fillText(name, X(v), y + 54);
  }
  const x = X(gap), robot = Math.max(left + 23, Math.min(w - left - 23, x)), side = x > w * .62 ? -1 : 1, next = [-BAND, 0, BAND].reduce((a, c) => (Math.abs(c - gap) < Math.abs(a - gap) ? c : a));
  head(g, robot, 59, 19, C.yellow, [Math.sign(next - gap) * .9, .5]);
  g.fillStyle = C.yellow; g.beginPath(); g.moveTo(x, y - 3); g.lineTo(x - 6, y - 13); g.lineTo(x + 6, y - 13); g.fill();
  g.font = '700 21px "Space Grotesk", Inter, sans-serif'; g.textAlign = side > 0 ? 'left' : 'right'; g.fillStyle = C.ink; g.fillText(percent(gap), robot + side * 33, 57);
  gauge.canvas.setAttribute('aria-label', `The S&P 500 is ${percent(gap)} from its 200-day average of ${average.toFixed(1)}. Below −2% the rule holds none of the 2x fund, above +2% both parts.`);
}

function drawTrend(t, trades) {
  const from = Math.max(0, t.days.length - 252), last = t.days.length - 1, i = [...t.days.keys()].slice(from), pick = f => i.map(f), strip = [];
  for (const k of i) {
    const r = reading(t.days.slice(Math.max(0, k - 12), k + 1), t.readings.slice(Math.max(0, k - 12), k + 1), t.days[k]), color = HELD[r ? r.a + r.b : 0];
    if (strip.at(-1)?.color === color) strip.at(-1).to = k + 1; else strip.push({ from: k, to: k + 1, color });
  }
  const marks = Object.values(Object.fromEntries((trades ?? []).filter(x => x.symbol === book.double).map(x => {
    const k = t.days.indexOf(x.day); return [k + 'bs'[+(x.side < 0)], { x: k, v: t.close[k], text: x.side > 0 ? 'Bought' : 'Sold', color: x.side > 0 ? C.orange : x.pnl < 0 ? C.red : C.yellow }];
  }))).filter(m => m.x >= from);
  const months = i.filter(k => k > from + 4 && t.days[k].slice(0, 7) !== t.days[k - 1].slice(0, 7));
  line.draw({
    span: [from, last + 1], label: v => v.toFixed(0), marks, strip,
    ticks: months.filter((_, n) => n % 2 === 0).map(k => ({ x: k, text: monthName(t.days[k]) })),
    lines: [{ x: i, v: pick(k => t.readings[k]?.average), color: '#b9b6aa', width: 1.5, dash: [5, 4] }, { x: i, v: pick(k => t.close[k]), color: C.yellow, width: 2 }],
    area: { x: i, low: pick(k => t.readings[k] && t.readings[k].average * (1 - BAND)), high: pick(k => t.readings[k] && t.readings[k].average * (1 + BAND)) },
    tags: [{ v: t.close[last], text: t.close[last].toFixed(1), color: C.yellow }],
    tip: x => { const k = Math.max(from, Math.min(last, Math.round(x))), r = t.readings[k]; return { x: k, text: `${dayFull(t.days[k])}\nS&P 500  ${t.close[k].toFixed(2)}\nAverage  ${r.average.toFixed(2)}\nGap      ${percent(r.gap)}` }; },
  });
  line.canvas.setAttribute('aria-label', `The S&P 500 over one year, now ${t.close[last].toFixed(0)}, against its 200-day average of ${t.readings[last].average.toFixed(0)}.`);
}

function drawGrowth(sum) {
  const { past, flows } = book, start = Date.parse(flows[0].t), points = sum?.points ?? [{ t: start, desk: 100, alone: 100 }], age = (points.at(-1).t - start) / DAY;
  const span = [31, 92, 183, 365].find(n => age < n * .8) ?? Math.max(365, age * 1.02), x = past.low.map((_, d) => start + d * 365 / 252 * DAY), end = points.at(-1);
  const ticks = [];
  if (span === 31) for (let n = 0; n < 31; n += 7) ticks.push(start + n * DAY);
  else for (let d = new Date(start), n = 1; n < span / 28; n++) ticks.push(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12));
  const every = Math.ceil(ticks.length / 6);
  growth.draw({
    span: [start, start + span * DAY], base: 100, label: v => '$' + v.toFixed(v % 1 ? 1 : 0),
    ticks: ticks.filter((_, n) => n % every === 0).map(t => ({ x: t, text: (span === 31 ? dayShort : monthName)(new Date(t).toISOString().slice(0, 10)) })),
    area: { x, low: past.low, high: past.high },
    lines: [{ x: points.map(p => p.t), v: points.map(p => p.alone), color: '#8f8e88', width: 1.5 }, { x: points.map(p => p.t), v: points.map(p => p.desk), color: C.yellow, width: 2.2 }],
    tags: sum ? [{ x: end.t, v: end.desk, text: '$' + end.desk.toFixed(2), color: C.yellow }] : [],
    tip: t => {
      const d = Math.max(0, Math.min(252, Math.round((t - start) / DAY * 252 / 365))), range = t <= x.at(-1) + DAY ? `\nPast range     $${past.low[d].toFixed(0)}–$${past.high[d].toFixed(0)}` : '';
      if (t > end.t + span * DAY * .02) return { x: t, text: `${dayFull(new Date(t).toISOString().slice(0, 10))}${range}` };
      const p = points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
      return { x: p.t, text: `${p === end ? asStamp.format(p.t) : dayFull(p.day)}\nThis account   $${p.desk.toFixed(2)}\nAll S&P 500    $${p.alone.toFixed(2)}${range}` };
    },
  });
  growth.canvas.setAttribute('aria-label', `Of each $100 put in, the account now holds $${end.desk.toFixed(2)}. All in the S&P 500 it would be $${end.alone.toFixed(2)}.`);
}

function drawOrders(orders, trades) {
  const ol = $('orders');
  put($('n-orders'), orders ? `${orders.length} ORDERS` : '');
  if (!orders?.length) return ol.replaceChildren(el('li', 'empty', orders ? 'No orders yet.' : missing('orders')));
  ol.replaceChildren(...[...orders].sort((a, b) => time(b.created_at) - time(a.created_at)).map(o => {
    const done = +o.cumulative_quantity, buy = o.side === 'buy', price = +o.average_price, pnl = buy ? null : trades.filter(t => t.id === o.id).reduce((s, t) => s + t.pnl, 0);
    const state = done ? '' : { cancelled: 'CANCELLED', rejected: 'REJECTED', failed: 'FAILED', voided: 'CANCELLED' }[o.state] ?? 'WAITING';
    const li = el('li'), row = el('div', done ? (buy ? 'BUY' : pnl < 0 ? 'LOST' : 'SELL') : 'BLOCK'), size = done ? done * price : +(o.dollar_based_amount?.amount ?? 0);
    row.append(el('time', '', asStamp.format(time(o.last_transaction_at ?? o.created_at))), el('span', 'tag', buy ? 'BUY' : 'SELL'),
      badge(o.symbol, o.symbol === book.double ? C.orange : C.yellow), el('b', '', o.symbol), el('span', 'side ' + (pnl == null ? '' : sign(pnl)), pnl == null || !done ? money(size, false) : money(pnl)),
      el('span', 'reason', done ? `↳ ${done.toFixed(4)} shares at ${money(price, false)}` + (buy ? '' : `, ${money(size, false)} back`) : `↳ ${state.toLowerCase()}`));
    li.append(row); return li;
  }));
}

// ---- opening and closing the tab -------------------------------------------
export function prepare(data) {
  book = data;
  const { past, core } = book, last = a => '$' + a.at(-1).toFixed(0), alone = past.alone;
  put($('growth-note'), `Shaded: where $100 stood in 9 of 10 cases, running this rule over prices since ${past.from}. After a full year: ${last(past.low)} to ${last(past.high)}, on average ${last(past.average)}, and less than $100 about 1 time in ${Math.round(1 / past.below)}. All in the S&P 500: $${alone.low.toFixed(0)} to $${alone.high.toFixed(0)}, on average $${alone.average.toFixed(0)}, less than $100 about 1 time in ${Math.round(1 / alone.below)}.`);
}
export function open() {
  shown = true;
  gauge ??= surface($('gauge'), drawGauge); growth ??= new Lines($('growth')); line ??= new Lines($('trend'));
  $('again').onclick = retry;
  if (number) for (const name in READS) watch(name); else connect();
  render(); document.fonts?.ready.then(render);          // a canvas does not redraw by itself once its fonts are in
}
export function close() {
  shown = false;
  for (const name in stops) { stops[name](); delete stops[name]; }
  document.body.classList.remove('fresh', 'blocked');
}

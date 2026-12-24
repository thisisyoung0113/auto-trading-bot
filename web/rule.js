// The arithmetic behind the real-money tab, without the page: what the weekly rule says
// (the same reading as desk/trend.py), and what the account was worth on each day.
export const DAYS = 200, BAND = .02, PART = .25;

const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function newYork(t) {
  const p = Object.fromEntries(clock.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// Robinhood writes some times down to the nanosecond, which not every browser reads.
export const time = text => Date.parse(String(text).replace(/(\.\d{3})\d+/, '$1'));
const plus = (day, n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekday = day => new Date(day + 'T00:00Z').getUTCDay();
export const monday = day => plus(day, -((weekday(day) + 6) % 7));

// ---- the rule --------------------------------------------------------------
// Part A is in while the price is above its average, part B from 2% above until 2% below.
export function read(close) {
  let sum = 0, b = false;
  return close.map((c, i) => {
    sum += c - (i >= DAYS ? close[i - DAYS] : 0);
    if (i < DAYS - 1) return null;
    const average = sum / DAYS, gap = c / average - 1;
    if (Math.abs(gap) > BAND) b = gap > 0;
    return { average, gap, a: gap > 0, b };
  });
}
// A check acts on the last close of the week before its own.
export function reading(days, readings, day) {
  const start = monday(day);
  for (let i = days.length - 1; i >= 0; i--) if (days[i] < start) return readings[i];
  return null;
}
export function nextCheck(check, now = Date.now()) {
  const { day, time } = newYork(now);
  for (let n = 0; ; n++) if (weekday(plus(day, n)) === check.weekday && (n || time < check.time)) return plus(day, n);
}

// ---- the account -----------------------------------------------------------
// Prices are looked up by symbol and day in `split` (adjusted for splits) and `all` (for dividends too).
// The second is lower by the dividends paid since, so a gain measured on it includes them.
const paidSince = ({ split, all }, symbol, day) => { const close = split[symbol]?.[day]; return close ? close - (all[symbol]?.[day] ?? close) : 0; };
// How many of today's shares one share was at that price: 2 after a 2-for-1 split.
const SPLITS = [.1, .2, .5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20];
function since(split, symbol, day, price) {
  const close = split[symbol]?.[day], far = r => Math.abs(Math.log(price / close / r));
  return close ? SPLITS.reduce((a, b) => (far(b) < far(a) ? b : a)) : 1;
}

// Orders as Robinhood lists them, turned into trades in today's shares, oldest first. A sale carries its gain over the average cost.
export function filled(orders, split = {}) {
  const lots = {}, fills = o => (o.executions?.length ? o.executions : +o.cumulative_quantity ? [{ quantity: o.cumulative_quantity, price: o.average_price, fees: o.fees, timestamp: o.last_transaction_at }] : []);
  return orders.flatMap(o => fills(o).map(e => {
    const t = time(e.timestamp), { day } = newYork(t), times = since(split, o.symbol, day, +e.price);
    return { id: o.id, symbol: o.symbol, side: o.side === 'buy' ? 1 : -1, quantity: e.quantity * times, price: e.price / times, fees: +e.fees || 0, t, day };
  })).sort((a, b) => a.t - b.t).map(e => {
    const lot = lots[e.symbol] ||= { shares: 0, cost: 0 }, each = lot.shares ? lot.cost / lot.shares : e.price;
    if (e.side > 0) { lot.shares += e.quantity; lot.cost += e.quantity * e.price + e.fees; return e; }
    lot.shares = Math.max(0, lot.shares - e.quantity); lot.cost = each * lot.shares;
    return { ...e, pnl: e.quantity * (e.price - each) - e.fees };
  });
}

// trades: from filled(); prices: { symbol: { now, before, beforeDay } }, before being the previous close.
// `total` is Robinhood's own figure for the account; without one, the trades and prices give it.
export function worth({ flows, core, trades, split, all, prices, total, now }) {
  flows = flows.map(f => {
    const { day } = newYork(f.t), price = f.price / since(split, core, day, f.price);
    return { amount: f.amount, t: Date.parse(f.t), day, price, cost: price - paidSince({ split, all }, core, day) };
  });
  trades = trades.map(t => ({ ...t, cost: t.price - paidSince({ split, all }, t.symbol, t.day) }));
  const put = day => flows.reduce((s, f) => s + (f.day <= day ? f.amount : 0), 0);
  const at = (day, price) => put(day) + trades.reduce((s, t) => (t.day <= day ? s + t.side * t.quantity * (price(t.symbol) - t.cost) - t.fees : s), 0);
  const first = flows[0], { day: today } = newYork(now), last = prices[core];

  // Money that came in or went out unannounced is not a gain or a loss.
  const expected = at(today, s => prices[s]?.now ?? 0), drift = (total ??= expected) - expected;
  const moved = Math.abs(drift) > Math.max(1, .03 * put(today)) ? drift : 0;

  const points = [{ t: first.t, day: first.day, value: first.amount, desk: 100, alone: 100 }], seen = {};
  let counted = first.amount;
  const add = (t, day, value, extra, price) => {
    const before = points.at(-1), came = put(day) - counted + extra;
    counted = put(day);
    points.push({ t, day, value, desk: before.desk * (value - came) / before.value, alone: 100 * (1 + (price - first.cost) / first.price) });
  };
  for (const day of Object.keys(split[core] ?? {}).sort()) {
    for (const s in split) seen[s] = all[s]?.[day] ?? split[s][day] ?? seen[s];
    if (day >= first.day && day < today) add(Date.parse(day + 'T21:00Z'), day, at(day, s => seen[s] ?? prices[s]?.now ?? 0), 0, seen[core]);
  }
  add(now, today, total, moved, last.now);

  const base = last.beforeDay < first.day ? put(today) : at(last.beforeDay, s => prices[s]?.before ?? 0) + put(today) - put(last.beforeDay);
  return {
    points, moved, put: put(today) + moved, gain: total - put(today) - moved, today: total - moved - base,
    alone: flows.reduce((s, f) => s + f.amount / f.price * (last.now - f.cost), 0),        // the gain, had it all gone into the core fund
  };
}

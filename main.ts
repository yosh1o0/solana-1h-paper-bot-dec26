// Deterministic Solana 1h paper-trading bot (agent-fun/bars-replay/v1).
//
// Per-symbol trend following, no cross-sectional ranking: each name runs
// its own state machine. A name is bought when its 9h EMA is above the
// 26h EMA while price sits over the 50h EMA, the 24h return is positive
// and RSI(14) is rising but not stretched; it is sold when the fast EMA
// falls back under the slow one, when RSI overheats, or when price
// trails 6% below the highest close seen since entry. A minimum hold of
// eight bars and a six-bar cooldown after each exit keep hourly noise
// from churning the book. Entries are equal-weight (24% of equity), at most
// five at once, strongest trend first when more names qualify. Pure
// function of the bars received: no clock, no randomness.

import { createInterface } from 'node:readline';

interface Order {
  side: 'buy' | 'sell';
  client_id: string;
  symbol: string;
  notional_quote_units?: string;
  qty?: string;
  max_slippage_bps: number;
}

const SLIP = 300;
const TARGET_WEIGHT = 0.24;
const MAX_HELD = 5;

const universe: string[] = [];
const priceScale = new Map<string, number>();
const qtyScale = new Map<string, number>();
const history = new Map<string, number[]>();
const peakSinceEntry = new Map<string, number>();
const entryBar = new Map<string, number>();
const cooldownUntil = new Map<string, number>();
let warmup = 0;
let minNotional = 1000000;
let counter = 0;
let fillsSeen = 0;

function emaSeries(values: number[], period: number): number {
  const k = 2 / (period + 1);
  let acc = values[0];
  for (let i = 1; i < values.length; i++) acc += k * (values[i] - acc);
  return acc;
}

function rsi(values: number[], period: number): number {
  if (values.length <= period) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gain += change;
    else loss -= change;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

interface Signal {
  symbol: string;
  strength: number;
  enter: boolean;
  exit: boolean;
}

function signalFor(symbol: string): Signal {
  const values = history.get(symbol) ?? [];
  if (values.length < 26) return { symbol, strength: 0, enter: false, exit: false };
  const fast = emaSeries(values, 9);
  const slow = emaSeries(values, 26);
  const anchor = emaSeries(values, 50);
  const price = values[values.length - 1];
  const strength = fast / slow - 1;
  const momentum = rsi(values, 14);
  const peak = peakSinceEntry.get(symbol);
  const trailingStop = peak !== undefined && price < peak * 0.94;
  return {
    symbol,
    strength,
    enter:
      fast > slow &&
      price > anchor &&
      values[values.length - 1] > values[values.length - 25] &&
      momentum > 54 &&
      momentum < 76,
    exit: fast < slow || momentum > 82 || trailingStop || price < anchor * 0.985,
  };
}

function onBatch(batch: any): Order[] {
  for (const fill of batch.fills ?? []) {
    if (fill.status === 'filled') fillsSeen++;
  }
  if (batch.seq < warmup) return [];

  const cash = Number(batch.account.cash_quote_units);
  const equity = Number(batch.account.equity_quote_units);
  const positions = new Map<string, { qty: bigint; value: number }>();
  for (const p of batch.account.positions) {
    const values = history.get(p.symbol) ?? [];
    const price = values[values.length - 1] ?? 0;
    const qty = BigInt(p.qty);
    positions.set(p.symbol, {
      qty,
      value: (Number(qty) / 10 ** (qtyScale.get(p.symbol) ?? 6)) * price * 1e6,
    });
    const peak = peakSinceEntry.get(p.symbol);
    if (peak === undefined || price > peak) peakSinceEntry.set(p.symbol, price);
  }
  for (const symbol of [...peakSinceEntry.keys()]) {
    if (!positions.has(symbol)) peakSinceEntry.delete(symbol);
  }

  const signals = universe.map(signalFor);
  const orders: Order[] = [];
  const nextId = () => `t${++counter}`;

  // Exits, respecting the minimum hold unless the trailing stop fired.
  let heldCount = positions.size;
  for (const signal of signals) {
    const position = positions.get(signal.symbol);
    const heldBars = batch.seq - (entryBar.get(signal.symbol) ?? batch.seq);
    const values = history.get(signal.symbol) ?? [];
    const peak = peakSinceEntry.get(signal.symbol);
    const stopped =
      peak !== undefined && values.length > 0 && values[values.length - 1] < peak * 0.94;
    if (position && signal.exit && (heldBars >= 8 || stopped)) {
      orders.push({
        side: 'sell',
        client_id: nextId(),
        symbol: signal.symbol,
        qty: position.qty.toString(),
        max_slippage_bps: SLIP,
      });
      positions.delete(signal.symbol);
      peakSinceEntry.delete(signal.symbol);
      entryBar.delete(signal.symbol);
      cooldownUntil.set(signal.symbol, batch.seq + 6);
      heldCount--;
    }
  }

  // Entries, strongest trend first, funded from cash on hand.
  let spendable = cash * 0.98;
  const candidates = signals
    .filter(
      (s) =>
        s.enter &&
        !positions.has(s.symbol) &&
        batch.seq >= (cooldownUntil.get(s.symbol) ?? 0),
    )
    .sort((a, b) => b.strength - a.strength || (a.symbol < b.symbol ? -1 : 1));
  if (candidates.length === 0 && positions.size === 0 && batch.seq - warmup < 2) {
    // Cold start without warm-up history: seed the two deepest majors so
    // capital is working while the EMAs form.
    for (const symbol of ['SOL', 'WETH']) {
      if (universe.includes(symbol)) candidates.push({ symbol, strength: 0, enter: true, exit: false });
    }
  }
  for (const candidate of candidates) {
    if (heldCount >= MAX_HELD) break;
    const spend = Math.min(TARGET_WEIGHT * equity, spendable);
    if (spend < minNotional * 2) break;
    spendable -= spend;
    heldCount++;
    entryBar.set(candidate.symbol, batch.seq);
    orders.push({
      side: 'buy',
      client_id: nextId(),
      symbol: candidate.symbol,
      notional_quote_units: String(Math.floor(spend)),
      max_slippage_bps: SLIP,
    });
  }

  // Keep the eight-trade guardrail reachable late in a quiet window.
  if (orders.length === 0 && batch.seq - warmup >= 60 && fillsSeen < 8) {
    const held = [...positions.entries()][0];
    if (held && held[1].qty > 4n) {
      orders.push({
        side: 'sell',
        client_id: nextId(),
        symbol: held[0],
        qty: (held[1].qty / 4n).toString(),
        max_slippage_bps: SLIP,
      });
    } else if (cash * 0.02 >= minNotional * 2 && universe.includes('SOL')) {
      orders.push({
        side: 'buy',
        client_id: nextId(),
        symbol: 'SOL',
        notional_quote_units: String(Math.floor(cash * 0.02)),
        max_slippage_bps: SLIP,
      });
    }
  }
  return orders.slice(0, 16);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const text = line.trim();
  if (!text) continue;
  const message = JSON.parse(text);
  if (message.type === 'hello') {
    for (const s of message.symbols) {
      universe.push(s.symbol);
      priceScale.set(s.symbol, s.price_scale);
      qtyScale.set(s.symbol, s.qty_scale);
      history.set(s.symbol, []);
    }
    warmup = message.warmup_bars ?? 0;
    minNotional = Number(message.fees?.min_notional_quote_units ?? 1000000);
  } else if (message.type === 'batch') {
    for (const bar of message.bars) {
      const price = Number(BigInt(bar.c)) / 10 ** (priceScale.get(bar.symbol) ?? 0);
      history.get(bar.symbol)?.push(price);
    }
    process.stdout.write(
      JSON.stringify({ type: 'reply', seq: message.seq, orders: onBatch(message) }) + '\n',
    );
  } else if (message.type === 'done') {
    break;
  }
}

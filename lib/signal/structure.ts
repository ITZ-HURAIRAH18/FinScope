import type { Candle } from '@/lib/market-agent';
import type { RsiDivergence, StructureSnapshot, TrendDir } from './types';

/**
 * Market structure from REAL candles — pure functions (unit-tested).
 *
 * - Swing pivots: fractal method — a bar whose high exceeds `lookback` highs
 *   on BOTH sides is a swing high (and symmetrically for lows). Only fully
 *   formed pivots count (the last `lookback` bars can't confirm one).
 * - Trend: compare the last two pivot highs and lows — HH+HL = UP,
 *   LH+LL = DOWN, mixed = RANGE, insufficient data = UNKNOWN.
 * - Support/resistance: nearest confirmed pivot low/high below/above price.
 * - BOS: most recent close beyond the latest opposing pivot (break of
 *   structure) within the loaded window; reported as BULLISH/BEARISH/null.
 */

export interface Swing {
  /** Index of the pivot bar in the candle array. */
  i: number;
  price: number;
  timeMs: number;
}

export function findSwings(
  candles: Candle[],
  lookback = 2
): { highs: Swing[]; lows: Swing[] } {
  const highs: Swing[] = [];
  const lows: Swing[] = [];
  if (candles.length < lookback * 2 + 1 || lookback < 1) return { highs, lows };

  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j][2] >= candles[i][2]) isHigh = false;
      if (candles[j][3] <= candles[i][3]) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ i, price: candles[i][2], timeMs: candles[i][0] });
    if (isLow) lows.push({ i, price: candles[i][3], timeMs: candles[i][0] });
  }
  return { highs, lows };
}

/** Classify trend from the last two confirmed pivots of each kind. */
export function trendFromSwings(swings: { highs: Swing[]; lows: Swing[] }): TrendDir {
  const { highs, lows } = swings;
  if (highs.length < 2 || lows.length < 2) return 'UNKNOWN';

  const h1 = highs[highs.length - 1].price;
  const h0 = highs[highs.length - 2].price;
  const l1 = lows[lows.length - 1].price;
  const l0 = lows[lows.length - 2].price;

  const higherHigh = h1 > h0;
  const higherLow = l1 > l0;
  if (higherHigh && higherLow) return 'UP';
  if (!higherHigh && !higherLow) return 'DOWN';
  return 'RANGE';
}

/** Nearest swing low below price / swing high above price. */
export function nearestLevels(
  swings: { highs: Swing[]; lows: Swing[] },
  price: number
): { support: number | null; resistance: number | null } {
  let support: number | null = null;
  for (const low of swings.lows) {
    if (low.price < price && (support === null || low.price > support)) support = low.price;
  }
  let resistance: number | null = null;
  for (const high of swings.highs) {
    if (high.price > price && (resistance === null || high.price < resistance)) resistance = high.price;
  }
  return { support, resistance };
}

/**
 * Swing prices strictly above (for LONG targets) / below (SHORT) current
 * price, sorted nearest-first — used as TP anchors by levels.ts.
 */
export function targetLevels(
  swings: { highs: Swing[]; lows: Swing[] },
  price: number,
  direction: 'LONG' | 'SHORT',
  max = 4
): number[] {
  const raw =
    direction === 'LONG'
      ? swings.highs.filter((h) => h.price > price).map((h) => h.price)
      : swings.lows.filter((l) => l.price < price).map((l) => l.price);
  raw.sort((a, b) => (direction === 'LONG' ? a - b : b - a));
  return raw.slice(0, max);
}

/**
 * Latest break of structure: the most recent close beyond the latest pivot
 * that formed BEFORE it. Returns null when no such break exists in-window.
 */
export function detectBos(
  candles: Candle[],
  swings: { highs: Swing[]; lows: Swing[] }
): 'BULLISH' | 'BEARISH' | null {
  const lastHigh = swings.highs[swings.highs.length - 1];
  const lastLow = swings.lows[swings.lows.length - 1];

  let bull: { i: number } | null = null;
  let bear: { i: number } | null = null;

  if (lastHigh) {
    for (let i = lastHigh.i + 1; i < candles.length; i++) {
      if (candles[i][4] > lastHigh.price) {
        bull = { i };
        break;
      }
    }
  }
  if (lastLow) {
    for (let i = lastLow.i + 1; i < candles.length; i++) {
      if (candles[i][4] < lastLow.price) {
        bear = { i };
        break;
      }
    }
  }
  if (bull && bear) return bull.i >= bear.i ? 'BULLISH' : 'BEARISH';
  return bull ? 'BULLISH' : bear ? 'BEARISH' : null;
}

/** Convenience: everything structure-related for one timeframe. */
export function analyzeStructure(candles: Candle[]): StructureSnapshot {
  const price = candles.length ? candles[candles.length - 1][4] : 0;
  const swings = findSwings(candles);
  return {
    trend: trendFromSwings(swings),
    ...nearestLevels(swings, price),
    bos: detectBos(candles, swings),
    swingHighCount: swings.highs.length,
    swingLowCount: swings.lows.length,
  };
}

/**
 * Detect bullish/bearish RSI divergence on the last two confirmed swing pivots.
 * Bullish: price makes a lower low while RSI makes a higher low (> 2 pts).
 * Bearish: price makes a higher high while RSI makes a lower high (> 2 pts).
 */
export function detectRsiDivergence(
  swings: { highs: Swing[]; lows: Swing[] },
  rsiSeries: (number | null)[]
): RsiDivergence {
  if (swings.lows.length >= 2) {
    const l1 = swings.lows[swings.lows.length - 1];
    const l0 = swings.lows[swings.lows.length - 2];
    const r1 = rsiSeries[l1.i];
    const r0 = rsiSeries[l0.i];
    if (r1 !== null && r1 !== undefined && r0 !== null && r0 !== undefined) {
      if (l1.price < l0.price && r1 > r0 + 2) return 'BULLISH';
    }
  }
  if (swings.highs.length >= 2) {
    const h1 = swings.highs[swings.highs.length - 1];
    const h0 = swings.highs[swings.highs.length - 2];
    const r1 = rsiSeries[h1.i];
    const r0 = rsiSeries[h0.i];
    if (r1 !== null && r1 !== undefined && r0 !== null && r0 !== undefined) {
      if (h1.price > h0.price && r1 < r0 - 2) return 'BEARISH';
    }
  }
  return 'NONE';
}

/** Immediate + secondary (major) support and resistance from swing pivots. */
export function majorSupportResistance(
  swings: { highs: Swing[]; lows: Swing[] },
  price: number
): {
  immediateSupport: number | null;
  majorSupport: number | null;
  immediateResistance: number | null;
  majorResistance: number | null;
} {
  const supports = swings.lows
    .filter((l) => l.price < price)
    .map((l) => l.price)
    .sort((a, b) => b - a); // nearest first
  const resistances = swings.highs
    .filter((h) => h.price > price)
    .map((h) => h.price)
    .sort((a, b) => a - b); // nearest first

  const dedup = (arr: number[], minGapPct = 0.005) => {
    const out: number[] = [];
    for (const v of arr) {
      if (out.every((existing) => Math.abs(existing - v) / Math.max(price, 1e-9) > minGapPct)) {
        out.push(v);
      }
    }
    return out;
  };

  const s = dedup(supports);
  const r = dedup(resistances);
  return {
    immediateSupport: s[0] ?? null,
    majorSupport: s[1] ?? null,
    immediateResistance: r[0] ?? null,
    majorResistance: r[1] ?? null,
  };
}

/**
 * Fibonacci retracement levels (0.382 / 0.500 / 0.618) anchored to the
 * significant high/low range of the swing pivots.
 */
export function computeFibLevels(
  swings: { highs: Swing[]; lows: Swing[] }
): { fib382: number | null; fib500: number | null; fib618: number | null } {
  if (swings.highs.length === 0 || swings.lows.length === 0) {
    return { fib382: null, fib500: null, fib618: null };
  }
  const recentHighs = swings.highs.slice(-6);
  const recentLows = swings.lows.slice(-6);
  const maxHigh = recentHighs.reduce((a, b) => (b.price > a.price ? b : a));
  const minLow = recentLows.reduce((a, b) => (b.price < a.price ? b : a));
  const range = maxHigh.price - minLow.price;
  if (!(range > 0)) return { fib382: null, fib500: null, fib618: null };

  // If the high came after the low (upswing), retrace down from high.
  // If the low came after the high (downswing), retrace up from low.
  const upswing = maxHigh.i >= minLow.i;
  return upswing
    ? {
        fib382: maxHigh.price - range * 0.382,
        fib500: maxHigh.price - range * 0.5,
        fib618: maxHigh.price - range * 0.618,
      }
    : {
        fib382: minLow.price + range * 0.382,
        fib500: minLow.price + range * 0.5,
        fib618: minLow.price + range * 0.618,
      };
}

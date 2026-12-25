"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  Sparkles,
  ShieldAlert,
  AlertTriangle,
  Calculator,
  TrendingUp,
  TrendingDown,
  Layers,
  Target,
  Activity,
  Compass,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, Badge, Button } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";

/**
 * Institutional-grade Prediction & Technical Analysis Card.
 *
 * Architecture:
 * - Deterministic Signal Engine (lib/signal/*): multi-timeframe indicators,
 *   structure, RSI divergence, Bollinger squeeze, Fib golden zone, confluence
 *   scoring, scenario triggers, and ATR-anchored trade plan.
 * - AI Strategist Layer (Gemini): synthesizes the deterministic JSON into
 *   executive thesis, market phase, bull/bear scenarios, and execution note.
 * - If Gemini is unavailable, `engineOnly` still renders the full quantitative
 *   dashboard without interruption.
 */

interface Prediction {
  bias: "LONG" | "SHORT" | "NEUTRAL";
  confidence: number;
  summary: string;
  reasons: string[];
  risks: string[];
  marketPhase?: string;
  bullScenario?: string;
  bearScenario?: string;
  executionNote?: string;
}

interface TakeProfit {
  price: number;
  rr: number;
  closePct: number;
}

interface TradePlan {
  direction: "LONG" | "SHORT" | "NO_TRADE";
  entryType: "market" | "limit-zone";
  entryPrice: number | null;
  entryZone: [number, number] | null;
  stopLoss: number | null;
  stopLossAtrMultiple: number | null;
  takeProfits: TakeProfit[];
  riskReward: number | null;
  duration: "scalp" | "intraday" | "swing" | null;
  timeInvalidationHours: number | null;
  invalidation: string | null;
  breakevenRule: string;
  validAgainWhen: string | null;
}

interface ScoreGroup {
  name: string;
  score: number;
  weight: number;
  detail: string;
}

interface Scoring {
  groups: ScoreGroup[];
  total: number;
  confidence: number;
  direction: "LONG" | "SHORT" | "NO_TRADE";
  agreeingGroups: number;
  requiredAgreeingGroups: number;
  noTradeReasons: string[];
}

interface KeyLevels {
  immediateSupport: number | null;
  majorSupport: number | null;
  immediateResistance: number | null;
  majorResistance: number | null;
  fib382: number | null;
  fib500: number | null;
  fib618: number | null;
  ema200: number | null;
  vwap: number | null;
  bbUpper: number | null;
  bbLower: number | null;
  bbSqueeze: boolean;
}

interface Scenarios {
  bullishTrigger: string;
  bearishTrigger: string;
  setupGrade: "A+" | "A" | "B" | "C" | "WAIT";
}

interface TfSummary {
  tf: string;
  trend: string;
  bos: string | null;
  rsi14: number | null;
  rsiDivergence: string;
  adx14: number | null;
  regime: string;
  bbSqueeze: boolean;
  obvTrend: string | null;
  lastPattern: string | null;
}

interface PredictResponse {
  symbol: string;
  prediction: Prediction | null;
  engineOnly: boolean;
  aiError: string | null;
  engine: {
    scoring: Scoring;
    plan: TradePlan;
    keyLevels?: KeyLevels;
    scenarios?: Scenarios;
    timeframes?: Record<string, TfSummary>;
    weightsVersion: string;
    caveats: string[];
  } | null;
  indicators: {
    price: number;
    rsi14: number | null;
    adx14: number | null;
    atrPct: number | null;
    ema50: number | null;
    ema200: number | null;
    regime: string | null;
  };
  data: {
    source: string;
    candleCount: number;
    windowStart: string;
    windowEnd: string;
    fetchedAt: string;
    stale: boolean;
    degraded: boolean;
  };
  generatedAt: string;
}

type Status = "loading" | "ready" | "unauth" | "unconfigured" | "ratelimited" | "error";

const AUTO_REFRESH_MS = 90_000;

const BIAS_STYLE: Record<
  Prediction["bias"],
  { variant: "success" | "error" | "muted"; label: string; className: string }
> = {
  LONG: { variant: "success", label: "BULLISH / LONG ▲", className: "text-success border-success/40 bg-success/10" },
  SHORT: { variant: "error", label: "BEARISH / SHORT ▼", className: "text-error border-error/40 bg-error/10" },
  NEUTRAL: { variant: "muted", label: "NEUTRAL / WAIT ●", className: "" },
};

const PLAN_STYLE: Record<
  TradePlan["direction"],
  { variant: "success" | "error" | "muted"; label: string; className: string }
> = {
  LONG: { variant: "success", label: "LONG SETUP ▲", className: "text-success border-success/40 bg-success/10" },
  SHORT: { variant: "error", label: "SHORT SETUP ▼", className: "text-error border-error/40 bg-error/10" },
  NO_TRADE: { variant: "muted", label: "NO ACTIVE TRADE · WAIT", className: "" },
};

const GRADE_STYLE: Record<Scenarios["setupGrade"], string> = {
  "A+": "bg-success/15 text-success border-success/40",
  A: "bg-success/10 text-success border-success/30",
  B: "bg-primary/10 text-primary border-primary/30",
  C: "bg-warning/10 text-warning border-warning/30",
  WAIT: "bg-muted text-muted-foreground border-border",
};

/** Position sizing: (balance × risk%) ÷ SL distance = units. Pure UI math. */
function PositionSizer({ plan, price }: { plan: TradePlan; price: number }) {
  const [balance, setBalance] = useState("10000");
  const [risk, setRisk] = useState("1");

  const entry = plan.entryPrice ?? price;
  const slDist = plan.stopLoss !== null ? Math.abs(entry - plan.stopLoss) : null;
  const b = Number(balance);
  const r = Number(risk);

  const valid =
    Number.isFinite(b) && b > 0 && Number.isFinite(r) && r > 0 && r <= 10 && slDist !== null && slDist > 0;
  const riskUsd = valid ? (b * r) / 100 : null;
  const units = valid && riskUsd !== null ? riskUsd / slDist : null;
  const notional = units !== null ? units * entry : null;
  const leverage = notional !== null && b > 0 ? notional / b : null;

  return (
    <div className="rounded-md border border-border/60 bg-muted/30 p-3 space-y-2">
      <div className="section-label flex items-center gap-1.5">
        <Calculator className="w-3.5 h-3.5 text-primary" aria-hidden />
        Risk &amp; Position Size Calculator
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[10px] text-muted-foreground space-y-1">
          Account Balance (USDT)
          <input
            type="number"
            min="1"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="w-full h-7 rounded border border-input bg-background px-2 text-xs font-mono outline-none focus:ring-1 focus:ring-ring/40"
          />
        </label>
        <label className="text-[10px] text-muted-foreground space-y-1">
          Risk per Trade (%)
          <input
            type="number"
            min="0.1"
            max="10"
            step="0.1"
            value={risk}
            onChange={(e) => setRisk(e.target.value)}
            className="w-full h-7 rounded border border-input bg-background px-2 text-xs font-mono outline-none focus:ring-1 focus:ring-ring/40"
          />
        </label>
      </div>
      {valid && units !== null && riskUsd !== null ? (
        <div className="grid grid-cols-4 gap-2 text-center pt-1">
          <div>
            <div className="text-[10px] text-muted-foreground">Position Size</div>
            <div className="value-mono text-xs">{units < 1 ? units.toFixed(4) : units.toFixed(3)}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Notional</div>
            <div className="value-mono text-xs">{notional !== null ? formatCurrency(notional) : "n/a"}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Max Risk ($)</div>
            <div className="value-mono text-xs text-warning">${riskUsd.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Eff. Leverage</div>
            <div className={`value-mono text-xs ${(leverage ?? 0) > 5 ? "text-error" : ""}`}>
              {leverage === null ? "n/a" : `${leverage.toFixed(2)}×`}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-[10px] text-muted-foreground">Enter a valid balance and risk (0.1–10%).</p>
      )}
      {(leverage ?? 0) > 5 && (
        <p className="text-[10px] text-error">
          ⚠ Effective leverage exceeds 5× — high liquidation risk. Keep within paper-trading risk limits.
        </p>
      )}
    </div>
  );
}

export default function PredictionCard({ symbol }: { symbol: string }) {
  const [status, setStatus] = useState<Status>("loading");
  const [data, setData] = useState<PredictResponse | null>(null);
  const [message, setMessage] = useState("");
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const response = await fetch(`/api/analysis/predict?symbol=${encodeURIComponent(symbol)}`);
      const body = await response.json().catch(() => ({}));

      if (response.ok) {
        setData(body as PredictResponse);
        setStatus("ready");
        return;
      }
      if (response.status === 401) return setStatus("unauth");
      if (response.status === 503) return setStatus("unconfigured");
      if (response.status === 429) {
        const retry = body.retryAfterSec ? ` Retry in ${body.retryAfterSec}s.` : "";
        setMessage(`${body.error ?? "Rate limited."}${retry}`);
        return setStatus("ratelimited");
      }
      setMessage(body.error ?? "Prediction failed. Please retry.");
      setStatus("error");
    } catch {
      setMessage("Network error — could not reach the prediction service.");
      setStatus("error");
    } finally {
      busyRef.current = false;
    }
  }, [symbol]);

  useEffect(() => {
    setStatus("loading");
    setData(null);
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const prediction = data?.prediction ?? null;
  const plan = data?.engine?.plan ?? null;
  const scoring = data?.engine?.scoring ?? null;
  const keyLevels = data?.engine?.keyLevels ?? null;
  const scenarios = data?.engine?.scenarios ?? null;
  const timeframes = data?.engine?.timeframes ?? null;

  const displayBias: Prediction["bias"] =
    prediction?.bias ??
    (scoring?.direction === "LONG" ? "LONG" : scoring?.direction === "SHORT" ? "SHORT" : "NEUTRAL");
  const displayConfidence = prediction?.confidence ?? scoring?.confidence ?? 0;

  return (
    <Card className="h-full">
      <CardHeader className="pb-3 border-b border-border/50">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" aria-hidden />
            <CardTitle className="text-base font-semibold">
              Institutional Prediction &amp; Quantitative Analysis
            </CardTitle>
          </div>
          <div className="flex items-center gap-2">
            {scenarios?.setupGrade && status === "ready" && (
              <span
                className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border ${GRADE_STYLE[scenarios.setupGrade]}`}
              >
                GRADE {scenarios.setupGrade}
              </span>
            )}
            {data?.indicators.regime && status === "ready" && (
              <Badge variant="muted" className="text-[10px] font-mono">
                {data.indicators.regime}
              </Badge>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={load}
              disabled={status === "loading"}
              aria-label="Refresh prediction"
              className="h-7 w-7 p-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${status === "loading" ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {/* ---- Non-ready states ------------------------------------------------ */}
        {status === "loading" && !data && (
          <div className="space-y-3 animate-pulse" aria-busy="true">
            <div className="h-8 w-44 rounded bg-muted" />
            <div className="h-20 w-full rounded bg-muted" />
            <div className="grid grid-cols-2 gap-3">
              <div className="h-24 rounded bg-muted" />
              <div className="h-24 rounded bg-muted" />
            </div>
            <div className="h-28 w-full rounded bg-muted" />
          </div>
        )}

        {status === "unauth" && (
          <p className="text-sm text-muted-foreground">
            Sign in to access multi-timeframe quantitative predictions for {symbol}.
          </p>
        )}
        {status === "unconfigured" && (
          <p className="text-sm text-muted-foreground flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" aria-hidden />
            AI predictions are not configured on this server (missing GEMINI_API_KEY).
          </p>
        )}
        {(status === "error" || status === "ratelimited") && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" aria-hidden />
              {message}
            </p>
            <Button variant="outline" size="sm" onClick={load}>
              Retry
            </Button>
          </div>
        )}

        {/* ---- Ready content ---------------------------------------------------- */}
        {data && status === "ready" && (
          <>
            {data.engineOnly && data.aiError && (
              <p className="text-xs text-warning flex items-start gap-2 bg-warning/10 rounded-md px-3 py-2">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
                {data.aiError}
              </p>
            )}

            {/* 1. Headline Verdict + Confidence + Market Phase */}
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant={BIAS_STYLE[displayBias].variant} className={BIAS_STYLE[displayBias].className}>
                    {BIAS_STYLE[displayBias].label}
                  </Badge>
                  {prediction?.marketPhase && (
                    <span className="text-xs font-medium text-foreground/80">
                      {prediction.marketPhase}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-muted-foreground">
                  {new Date(data.generatedAt).toLocaleTimeString()}
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground">
                    Evidence Strength / Confluence Confidence
                  </span>
                  <span className="text-xs font-mono font-semibold">{displayConfidence}/100</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      displayBias === "LONG"
                        ? "bg-success"
                        : displayBias === "SHORT"
                          ? "bg-error"
                          : "bg-primary"
                    }`}
                    style={{ width: `${displayConfidence}%` }}
                  />
                </div>
                <p className="text-[10px] text-muted-foreground mt-1">
                  Probabilistic evidence score derived from multi-timeframe confluence — never a profit guarantee.
                </p>
              </div>

              {prediction?.summary && (
                <p className="text-sm leading-relaxed text-foreground/90 border-l-2 border-primary/50 pl-3">
                  {prediction.summary}
                </p>
              )}

              {prediction?.executionNote && (
                <div className="text-xs text-muted-foreground bg-background/60 rounded px-2.5 py-2 border border-border/50">
                  <strong className="text-foreground/90">Execution Discipline:</strong> {prediction.executionNote}
                </div>
              )}
            </div>

            {/* 2. Multi-Timeframe Confluence Matrix */}
            {timeframes && Object.keys(timeframes).length > 0 && (
              <div className="rounded-lg border border-border/70 p-3 space-y-2">
                <div className="section-label flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-primary" aria-hidden />
                  Multi-Timeframe Matrix
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-[10px] text-muted-foreground border-b border-border/60">
                        <th className="text-left py-1.5 font-medium">TF</th>
                        <th className="text-left py-1.5 font-medium">Structure</th>
                        <th className="text-right py-1.5 font-medium">RSI-14</th>
                        <th className="text-right py-1.5 font-medium">ADX</th>
                        <th className="text-left py-1.5 pl-3 font-medium">OBV / Regime</th>
                        <th className="text-left py-1.5 font-medium">Signal / Pattern</th>
                      </tr>
                    </thead>
                    <tbody>
                      {["1d", "4h", "1h", "15m"]
                        .filter((k) => timeframes[k])
                        .map((k) => {
                          const t = timeframes[k];
                          const trendColor =
                            t.trend === "UP"
                              ? "text-success"
                              : t.trend === "DOWN"
                                ? "text-error"
                                : "text-muted-foreground";
                          return (
                            <tr key={t.tf} className="border-b border-border/30 last:border-0">
                              <td className="py-1.5 font-mono font-semibold uppercase">{t.tf}</td>
                              <td className={`py-1.5 font-mono ${trendColor}`}>
                                {t.trend}
                                {t.bos ? ` (${t.bos === "BULLISH" ? "BOS↑" : "BOS↓"})` : ""}
                              </td>
                              <td className="py-1.5 text-right font-mono">
                                {t.rsi14 !== null ? t.rsi14.toFixed(1) : "n/a"}
                              </td>
                              <td className="py-1.5 text-right font-mono">
                                {t.adx14 !== null ? t.adx14.toFixed(1) : "n/a"}
                              </td>
                              <td className="py-1.5 pl-3 text-[11px] text-muted-foreground">
                                {t.obvTrend ?? "n/a"} · {t.regime === "HIGH_VOLATILITY" ? "HIGH VOL" : t.regime}
                              </td>
                              <td className="py-1.5 text-[11px] text-foreground/80">
                                {t.rsiDivergence !== "NONE"
                                  ? `${t.rsiDivergence} RSI Div`
                                  : t.bbSqueeze
                                    ? "BB Squeeze"
                                    : t.lastPattern ?? "—"}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3. Scenario Analysis (Bull Case vs Bear Case) */}
            {(scenarios || prediction?.bullScenario || prediction?.bearScenario) && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-success/30 bg-success/5 p-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-success flex items-center gap-1.5 uppercase tracking-wide">
                    <TrendingUp className="w-3.5 h-3.5" aria-hidden />
                    Bullish Scenario
                  </div>
                  <p className="text-xs text-foreground/85 leading-relaxed">
                    {prediction?.bullScenario ?? scenarios?.bullishTrigger}
                  </p>
                </div>
                <div className="rounded-lg border border-error/30 bg-error/5 p-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-error flex items-center gap-1.5 uppercase tracking-wide">
                    <TrendingDown className="w-3.5 h-3.5" aria-hidden />
                    Bearish Scenario
                  </div>
                  <p className="text-xs text-foreground/85 leading-relaxed">
                    {prediction?.bearScenario ?? scenarios?.bearishTrigger}
                  </p>
                </div>
              </div>
            )}

            {/* 4. Deterministic Trade Plan */}
            {plan && (
              <div className="rounded-lg border border-border/70 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="section-label flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5 text-primary" aria-hidden />
                    Deterministic Trade Plan
                  </span>
                  <Badge variant="muted" className="text-[9px]">
                    Engine · ATR + Structure
                  </Badge>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <Badge
                    variant={PLAN_STYLE[plan.direction].variant}
                    className={PLAN_STYLE[plan.direction].className}
                  >
                    {PLAN_STYLE[plan.direction].label}
                  </Badge>
                  {plan.duration && (
                    <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wide">
                      {plan.duration} · {plan.timeInvalidationHours}h expiry
                    </span>
                  )}
                </div>

                {plan.direction === "NO_TRADE" && !plan.stopLoss && plan.validAgainWhen && (
                  <p className="text-xs text-muted-foreground">{plan.validAgainWhen}</p>
                )}

                {plan.stopLoss !== null && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="stat-block">
                      <div className="section-label text-[10px]">
                        Entry {plan.entryType === "limit-zone" ? "(Zone)" : "(Market)"}
                      </div>
                      <div className="value-mono text-xs">
                        {plan.entryPrice === null
                          ? "n/a"
                          : plan.entryZone
                            ? `${formatCurrency(plan.entryZone[0])} – ${formatCurrency(plan.entryZone[1])}`
                            : formatCurrency(plan.entryPrice)}
                      </div>
                    </div>
                    <div className="stat-block">
                      <div className="section-label text-[10px]">Stop Loss ({plan.stopLossAtrMultiple}× ATR)</div>
                      <div className="value-mono text-xs text-error">{formatCurrency(plan.stopLoss)}</div>
                    </div>
                    <div className="stat-block">
                      <div className="section-label text-[10px]">Headline R:R (TP2)</div>
                      <div className="value-mono text-xs text-success">1 : {plan.riskReward ?? "n/a"}</div>
                    </div>
                    <div className="stat-block">
                      <div className="section-label text-[10px]">Current Ref.</div>
                      <div className="value-mono text-xs">{formatCurrency(data.indicators.price)}</div>
                    </div>
                  </div>
                )}

                {plan.takeProfits.length > 0 && (
                  <div className="text-xs border-t border-border/60 pt-2">
                    <div className="grid grid-cols-4 gap-1 text-[10px] text-muted-foreground mb-1">
                      <span>Target</span>
                      <span className="text-right">Price</span>
                      <span className="text-right">R:R</span>
                      <span className="text-right">Scale-Out %</span>
                    </div>
                    {plan.takeProfits.map((tp, i) => (
                      <div key={i} className="grid grid-cols-4 gap-1 py-1 border-t border-border/40">
                        <span className="text-muted-foreground font-medium">TP{i + 1}</span>
                        <span className="text-right font-mono">{formatCurrency(tp.price)}</span>
                        <span className="text-right font-mono text-success">{tp.rr.toFixed(2)}R</span>
                        <span className="text-right font-mono">{tp.closePct}%</span>
                      </div>
                    ))}
                  </div>
                )}

                {plan.invalidation && (
                  <p className="text-[11px] text-muted-foreground">
                    <strong className="text-foreground/85">Invalidation:</strong> {plan.invalidation}
                  </p>
                )}
                {plan.direction !== "NO_TRADE" && plan.validAgainWhen && (
                  <p className="text-[11px] text-muted-foreground">
                    <strong className="text-foreground/85">Condition:</strong> {plan.validAgainWhen}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">{plan.breakevenRule}</p>

                {plan.stopLoss !== null && plan.entryPrice !== null && (
                  <PositionSizer plan={plan} price={data.indicators.price} />
                )}
              </div>
            )}

            {/* 5. Key Institutional Price Levels (Support / Resistance / Fibs / BB) */}
            {keyLevels && (
              <div className="rounded-lg border border-border/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="section-label flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-primary" aria-hidden />
                    Key Technical Levels (4H)
                  </span>
                  {keyLevels.bbSqueeze && (
                    <Badge variant="muted" className="text-[9px] text-warning border-warning/40">
                      BB Squeeze Active
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Imm. Support</div>
                    <div className="value-mono text-xs text-success">
                      {keyLevels.immediateSupport !== null ? formatCurrency(keyLevels.immediateSupport) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Major Support</div>
                    <div className="value-mono text-xs text-success">
                      {keyLevels.majorSupport !== null ? formatCurrency(keyLevels.majorSupport) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Imm. Resistance</div>
                    <div className="value-mono text-xs text-error">
                      {keyLevels.immediateResistance !== null ? formatCurrency(keyLevels.immediateResistance) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Major Resistance</div>
                    <div className="value-mono text-xs text-error">
                      {keyLevels.majorResistance !== null ? formatCurrency(keyLevels.majorResistance) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Fib 0.382</div>
                    <div className="value-mono text-xs">
                      {keyLevels.fib382 !== null ? formatCurrency(keyLevels.fib382) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">Fib 0.618 (Golden)</div>
                    <div className="value-mono text-xs text-primary">
                      {keyLevels.fib618 !== null ? formatCurrency(keyLevels.fib618) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">4H VWAP</div>
                    <div className="value-mono text-xs">
                      {keyLevels.vwap !== null ? formatCurrency(keyLevels.vwap) : "n/a"}
                    </div>
                  </div>
                  <div className="stat-block">
                    <div className="text-[10px] text-muted-foreground">EMA-200 (4H)</div>
                    <div className="value-mono text-xs">
                      {keyLevels.ema200 !== null ? formatCurrency(keyLevels.ema200) : "n/a"}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 6. Confluence Factor Breakdown */}
            {scoring && (
              <div className="rounded-lg border border-border/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <span className="section-label flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-primary" aria-hidden />
                    Factor Confluence Breakdown
                  </span>
                  <span className="value-mono text-xs">
                    {scoring.total > 0 ? "+" : ""}
                    {scoring.total}/±100 · {scoring.agreeingGroups}/{scoring.groups.length} agreeing
                    <span className="text-muted-foreground"> (need ≥{scoring.requiredAgreeingGroups})</span>
                  </span>
                </div>
                <div className="space-y-2">
                  {scoring.groups.map((g) => (
                    <div key={g.name} className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="w-20 text-[10px] text-muted-foreground uppercase shrink-0">{g.name}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full rounded-full ${g.score >= 0 ? "bg-success" : "bg-error"}`}
                            style={{ width: `${Math.min(100, Math.abs(g.score))}%` }}
                          />
                        </div>
                        <span className="w-10 text-right text-[10px] font-mono shrink-0">
                          {g.score > 0 ? "+" : ""}
                          {g.score}
                        </span>
                      </div>
                      <div className="text-[10px] text-muted-foreground pl-22 truncate" title={g.detail}>
                        {g.detail}
                      </div>
                    </div>
                  ))}
                </div>
                {scoring.noTradeReasons.length > 0 && (
                  <ul className="space-y-1 pt-1 border-t border-border/40">
                    {scoring.noTradeReasons.map((r, i) => (
                      <li key={i} className="text-[11px] text-muted-foreground flex gap-2">
                        <span className="text-warning" aria-hidden>⏸</span>
                        {r}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* 7. Key Drivers & Invalidation Risks */}
            {prediction && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="section-label mb-2 text-success">Key Quantitative Drivers</div>
                  <ul className="space-y-1.5">
                    {prediction.reasons.map((r, i) => (
                      <li key={i} className="text-xs text-muted-foreground flex gap-2">
                        <span className="text-success shrink-0" aria-hidden>✓</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="section-label mb-2 text-warning">Risk &amp; Invalidation Factors</div>
                  <ul className="space-y-1.5">
                    {prediction.risks.map((r, i) => (
                      <li key={i} className="text-xs text-muted-foreground flex gap-2">
                        <span className="text-warning shrink-0" aria-hidden>⚠</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Provenance + Disclaimer */}
            <div className="text-[10px] text-muted-foreground border-t border-border/60 pt-2.5 space-y-1">
              <div>
                Data: {data.data.source} · {data.data.candleCount} candles (15m/1h/4h/1d)
                {data.data.degraded ? " · engine unavailable (lightweight mode)" : ""}
                {data.data.stale ? " · cached (stale)" : ""}
              </div>
              <div>
                Window: {new Date(data.data.windowStart).toLocaleDateString()} →{" "}
                {new Date(data.data.windowEnd).toLocaleDateString()} · {new Date(data.data.fetchedAt).toLocaleTimeString()}
              </div>
              {data.engine && <div>Model: {data.engine.weightsVersion}</div>}
              <div className="flex items-start gap-1.5 pt-0.5">
                <ShieldAlert className="w-3 h-3 mt-0.5 shrink-0" aria-hidden />
                <span>
                  Deterministic engine levels + AI synthesis — <strong>not financial advice</strong>. Paper-trading
                  analysis only; any setup can be invalidated by market volatility.
                </span>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

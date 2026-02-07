import { z } from "zod";
import { createAgentApp } from "@lucid-agents/hono";
import { createAgent } from "@lucid-agents/core";
import { http } from "@lucid-agents/http";
import { payments, paymentsFromEnv } from "@lucid-agents/payments";

const agent = await createAgent({
  name: "forex-agent",
  version: "1.0.0",
  description: "Real-time currency exchange rates from the European Central Bank via Frankfurter API",
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

const BASE = "https://api.frankfurter.dev/v1";

// 1. FREE: Overview - top USD rates
addEntrypoint({
  key: "overview",
  description: "Current USD exchange rates for major currencies",
  input: z.object({}),
  price: "0",
  handler: async () => {
    const res = await fetch(`${BASE}/latest?base=USD&to=EUR,GBP,JPY,CAD,CHF`);
    const data: any = await res.json();
    return {
      output: {
        status: "succeeded",
        base: data.base,
        date: data.date,
        rates: data.rates,
        pairs: Object.entries(data.rates).map(([currency, rate]) => ({
          pair: `USD/${currency}`,
          rate,
        })),
      },
    };
  },
});

// 2. PAID: Convert between any 2 currencies
addEntrypoint({
  key: "convert",
  description: "Convert amount between any two currencies",
  input: z.object({
    amount: z.number().default(100),
    from: z.string().default("USD"),
    to: z.string().default("EUR"),
  }),
  price: "0.001",
  handler: async (ctx) => {
    const input = ctx.input as { amount: number; from: string; to: string };
    const res = await fetch(`${BASE}/latest?amount=${input.amount}&from=${input.from}&to=${input.to}`);
    const data: any = await res.json();
    return {
      output: {
        status: "succeeded",
        amount: data.amount,
        from: data.base,
        date: data.date,
        result: data.rates,
      },
    };
  },
});

// 3. PAID: Historical rates for a date range
addEntrypoint({
  key: "history",
  description: "Historical exchange rates for a date range",
  input: z.object({
    from_currency: z.string().default("USD"),
    to_currency: z.string().default("EUR"),
    start: z.string().default("2026-01-01"),
    end: z.string().default("2026-01-31"),
  }),
  price: "0.002",
  handler: async (ctx) => {
    const input = ctx.input as { from_currency: string; to_currency: string; start: string; end: string };
    const res = await fetch(`${BASE}/${input.start}..${input.end}?base=${input.from_currency}&to=${input.to_currency}`);
    const data: any = await res.json();
    const rates = Object.entries(data.rates || {}).map(([date, r]: any) => ({
      date,
      rate: r[input.to_currency],
    }));
    return {
      output: {
        status: "succeeded",
        base: data.base,
        target: input.to_currency,
        start: data.start_date,
        end: data.end_date,
        dataPoints: rates.length,
        rates,
      },
    };
  },
});

// 4. PAID: All supported currencies
addEntrypoint({
  key: "currencies",
  description: "List all supported currencies with current rates",
  input: z.object({
    base: z.string().default("USD"),
  }),
  price: "0.001",
  handler: async (ctx) => {
    const input = ctx.input as { base: string };
    const [currRes, rateRes] = await Promise.all([
      fetch(`${BASE}/currencies`),
      fetch(`${BASE}/latest?base=${input.base}`),
    ]);
    const currencies: any = await currRes.json();
    const rates: any = await rateRes.json();
    return {
      output: {
        status: "succeeded",
        base: input.base,
        date: rates.date,
        currencies: Object.entries(currencies).map(([code, name]) => ({
          code,
          name,
          rate: rates.rates[code] ?? null,
        })),
      },
    };
  },
});

// 5. PAID: Volatility analysis
addEntrypoint({
  key: "volatility",
  description: "Volatility analysis for a currency pair over a time window",
  input: z.object({
    from: z.string().default("USD"),
    to: z.string().default("EUR"),
    days: z.number().default(30),
  }),
  price: "0.003",
  handler: async (ctx) => {
    const input = ctx.input as { from: string; to: string; days: number };
    const end = new Date();
    const start = new Date(end.getTime() - input.days * 86400000);
    const startStr = start.toISOString().split("T")[0];
    const endStr = end.toISOString().split("T")[0];
    const res = await fetch(`${BASE}/${startStr}..${endStr}?base=${input.from}&to=${input.to}`);
    const data: any = await res.json();
    const values = Object.values(data.rates || {}).map((r: any) => r[input.to]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a: number, b: number) => a + b, 0) / values.length;
    const spread = max - min;
    const volatilityPct = ((spread / avg) * 100).toFixed(3);
    return {
      output: {
        status: "succeeded",
        pair: `${input.from}/${input.to}`,
        period: `${input.days} days`,
        dataPoints: values.length,
        min: min.toFixed(5),
        max: max.toFixed(5),
        average: avg.toFixed(5),
        spread: spread.toFixed(5),
        volatility: `${volatilityPct}%`,
      },
    };
  },
});

// 6. PAID: Comprehensive report
addEntrypoint({
  key: "report",
  description: "Comprehensive currency market report",
  input: z.object({}),
  price: "0.005",
  handler: async () => {
    const majors = ["EUR", "GBP", "JPY", "CAD", "CHF", "AUD", "CNY", "INR"];
    const end = new Date();
    const start7 = new Date(end.getTime() - 7 * 86400000);
    const [currentRes, weekRes] = await Promise.all([
      fetch(`${BASE}/latest?base=USD&to=${majors.join(",")}`),
      fetch(`${BASE}/${start7.toISOString().split("T")[0]}..${end.toISOString().split("T")[0]}?base=USD&to=${majors.join(",")}`),
    ]);
    const current: any = await currentRes.json();
    const week: any = await weekRes.json();
    const weekDates = Object.keys(week.rates || {}).sort();
    const firstDay = week.rates?.[weekDates[0]] || {};
    const analysis = majors.map((c) => {
      const now = current.rates[c];
      const then = firstDay[c];
      const change = then ? (((now - then) / then) * 100).toFixed(3) : "N/A";
      return { currency: c, current: now, weekAgo: then ?? "N/A", weekChange: `${change}%` };
    });
    return {
      output: {
        status: "succeeded",
        base: "USD",
        date: current.date,
        weekDataPoints: weekDates.length,
        currencies: analysis,
      },
    };
  },
});

export { app };

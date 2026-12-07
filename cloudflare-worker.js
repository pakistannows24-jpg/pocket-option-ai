const ALLOWED_ORIGIN = "https://pakistannows24-jpg.github.io";
const ALLOWED_SYMBOLS = new Set(["EURUSD","GBPUSD","USDJPY","AUDUSD","USDCAD","NZDUSD","USDCHF"]);

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) }
  });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, origin);
    if (url.pathname === "/health") {
      return json({ service: "APEX FX bridge", keyConfigured: Boolean(env.SIFTINGIO_API_KEY), market: "normal_fx_only" }, 200, origin);
    }
    if (url.pathname !== "/candles") return json({ error: "unknown_endpoint", hint: "Use /health or /candles?symbol=EURUSD&interval=1m" }, 404, origin);
    if (!env.SIFTINGIO_API_KEY) return json({ error: "missing_api_key", message: "Cloudflare secret SIFTINGIO_API_KEY is not configured." }, 503, origin);

    const symbol = (url.searchParams.get("symbol") || "EURUSD").replace("/", "").toUpperCase();
    const interval = (url.searchParams.get("interval") || "1m").toLowerCase();
    if (!ALLOWED_SYMBOLS.has(symbol)) return json({ error: "unsupported_symbol", message: "Free feed supports these major pairs: " + [...ALLOWED_SYMBOLS].join(", ") }, 400, origin);
    if (!["1m","5m","15m","30m","1h"].includes(interval)) return json({ error: "unsupported_interval" }, 400, origin);

    const end = new Date();
    const start = new Date(end.getTime() - 3 * 24 * 60 * 60 * 1000);
    const fmt = d => d.toISOString().slice(0, 10);
    const upstream = new URL("https://api.sifting.io/v1/hist/forex/" + symbol + "/bars");
    upstream.search = new URLSearchParams({ start: fmt(start), end: fmt(end), interval, order: "desc", limit: "2000" }).toString();

    try {
      const response = await fetch(upstream.toString(), {
        headers: { "X-API-Key": env.SIFTINGIO_API_KEY, "Accept": "application/json", "Accept-Encoding": "gzip" }
      });
      const body = await response.json();
      if (!response.ok) return json({ error: "upstream_error", status: response.status, details: body }, 502, origin);
      const bars = Array.isArray(body.data) ? body.data : [];
      const candles = bars.slice().reverse().map(b => ({
        time: b.t, open: Number(b.o), high: Number(b.h), low: Number(b.l), close: Number(b.c)
      })).filter(b => [b.open,b.high,b.low,b.close].every(Number.isFinite));
      return json({ source: "SiftingIO Forex", symbol, interval, asOf: body.meta?.as_of || null, candles }, 200, origin);
    } catch (error) {
      return json({ error: "proxy_error", message: String(error?.message || error) }, 502, origin);
    }
  }
};
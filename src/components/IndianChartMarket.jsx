import React, { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries } from "lightweight-charts";

// Helper to format dates for Kite historical API: yyyy-mm-dd hh:mm:ss
function formatKiteDate(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  // Space will be URL‑encoded automatically by fetch
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

function IndianChartMarket({ instrument_token = 13133570 }) {
  const chartRef = useRef(null);
  const candleSeriesRef = useRef(null);
  const currentCandleRef = useRef(null);
  const tooltipRef = useRef(null);
  const [credentials, setCredentials] = useState(null);

  // Get API key and token from backend proxy endpoint
  // Response example: { status, data: [{ ApiKey, Token, ... }] }
  useEffect(() => {
    const fetchCredentials = async () => {
      try {
        const res = await fetch(
          "https://tnscrm.twmresearchalert.com/gateway/get-kite-credentials.php"
        );
        if (!res.ok) return;
        const json = await res.json();
        const item = json?.data?.[0];
        if (item?.ApiKey && item?.Token) {
          setCredentials({
            apiKey: item.ApiKey,
            accessToken: item.Token,
          });
        } else {
          console.error("Token endpoint did not return ApiKey/Token");
        }
      } catch (err) {
        console.error("Failed to refresh Kite credentials", err);
      }
    };

    fetchCredentials();
  }, []);

  useEffect(() => {
    if (!credentials) return;

    const container = chartRef.current;
    const initialWidth = container.clientWidth || window.innerWidth || 900;
    // Subtract ~40px to account for time scale (x-axis) at the bottom
    const containerHeight = container.clientHeight || window.innerHeight || Math.max(320, 500);
    const initialHeight = Math.max(280, containerHeight - 40);

    const chart = createChart(container, {
      width: initialWidth,
      height: initialHeight,
      layout: {
        background: { color: "#020617" }, // slate-950
        textColor: "#e5e7eb", // slate-200
      },
      grid: {
        vertLines: { color: "#1f2937" }, // gray-800
        horzLines: { color: "#1f2937" },
      },
      rightPriceScale: {
        borderColor: "#1f2937",
      },
      timeScale: {
        borderColor: "#1f2937",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: 1, // Normal
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      priceFormat: {
        type: "price",
        precision: 2,
        minMove: 0.01,
      },
    });
    candleSeriesRef.current = candleSeries;

    // Fancy tooltip that follows crosshair
    const tooltip = document.createElement("div");
    tooltip.className =
      "absolute pointer-events-none rounded-md bg-slate-900/90 text-slate-100 text-xs px-3 py-2 shadow-lg border border-slate-700";
    tooltip.style.display = "none";
    tooltipRef.current = tooltip;
    container.style.position = "relative";
    container.appendChild(tooltip);

    const crosshairHandler = (param) => {
      if (!param.time || !param.point || !param.seriesPrices) {
        tooltip.style.display = "none";
        return;
      }

      const price =
        typeof param.seriesPrices.get === "function"
          ? param.seriesPrices.get(candleSeries)
          : param.seriesPrices?.[candleSeries] ?? null;
      if (price == null) {
        tooltip.style.display = "none";
        return;
      }

      const date = new Date(param.time * 1000);
      const timeStr = date.toLocaleString();

      tooltip.innerHTML = `
        <div class="font-semibold text-teal-300 mb-1">LTP: ${price.toFixed(
          2
        )}</div>
        <div class="text-[10px] text-slate-300">${timeStr}</div>
      `;

      const rect = container.getBoundingClientRect();
      const left = param.point.x + 16;
      const top = param.point.y + 16;
      tooltip.style.left = `${Math.min(
        left,
        rect.width - tooltip.offsetWidth - 8
      )}px`;
      tooltip.style.top = `${Math.min(
        top,
        rect.height - tooltip.offsetHeight - 8
      )}px`;
      tooltip.style.display = "block";
    };

    chart.subscribeCrosshairMove(crosshairHandler);

    // Responsive resize
    const handleResize = () => {
      const width = container.clientWidth || initialWidth;
      // Subtract ~40px to account for time scale (x-axis) at the bottom
      const containerHeight = container.clientHeight || window.innerHeight || Math.max(320, 500);
      const height = Math.max(280, containerHeight - 40);
      chart.applyOptions({ width, height });
    };

    window.addEventListener("resize", handleResize);

    // Preload 1 week of historical data from backend proxy
    // Backend proxies to Kite Historical API to avoid CORS
    (async () => {
      try {
        const now = new Date();
        const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const fromStr = formatKiteDate(from);
        const toStr = formatKiteDate(now);

        // Use backend proxy endpoint with query parameters
        const url = new URL("https://tnscrm.twmresearchalert.com/gateway/kite-historical.php");
        url.searchParams.append("instrument_token", instrument_token.toString());
        url.searchParams.append("from", fromStr);
        url.searchParams.append("to", toStr);
        url.searchParams.append("api_key", credentials.apiKey);
        url.searchParams.append("access_token", credentials.accessToken);

        const res = await fetch(url.toString());

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const json = await res.json();
        const rawCandles = json?.data?.candles || [];

        const candles = rawCandles.map((candle) => {
          const [ts, open, high, low, close] = candle;
          return {
            time: Math.floor(new Date(ts).getTime() / 1000), // unix seconds
            open,
            high,
            low,
            close,
          };
        });

        if (candles.length > 0) {
          candleSeries.setData(candles);
          currentCandleRef.current = candles[candles.length - 1];
        }
      } catch (err) {
        console.error("Failed to load historical candles", err);
      }
    })();

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.unsubscribeCrosshairMove(crosshairHandler);
      if (tooltipRef.current && tooltipRef.current.parentNode) {
        tooltipRef.current.parentNode.removeChild(tooltipRef.current);
      }
      chart.remove();
    };
  }, [credentials, instrument_token]);

  const processTick = (price) => {
    const minute = Math.floor(Date.now() / 60000) * 60000;
    const time = minute / 1000;

    let candle = currentCandleRef.current;

    if (!candle || candle.time !== time) {
      candle = { time, open: price, high: price, low: price, close: price };
      currentCandleRef.current = candle;
    } else {
      candle.high = Math.max(candle.high, price);
      candle.low = Math.min(candle.low, price);
      candle.close = price;
    }

    candleSeriesRef.current.update(candle);
  };

  useEffect(() => {
    if (!credentials) return;

    const ws = new WebSocket(
      `wss://ws.kite.trade?api_key=${credentials.apiKey}&access_token=${credentials.accessToken}`
    );

    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      ws.send(JSON.stringify({ a: "subscribe", v: [instrument_token] }));
      ws.send(JSON.stringify({ a: "mode", v: ["ltp", [instrument_token]] }));
    };

    ws.onmessage = async (event) => {
      // Kite sends BOTH control JSON messages and binary tick data
      // (see Kite Connect docs: https://kite.trade/docs/connect/v3/)

      // Text frames – control / meta messages
      if (typeof event.data === "string") {
        try {
          const msg = JSON.parse(event.data);
          console.log("Kite WS text message:", msg);
        } catch {
          // ignore non‑JSON text
        }
        return;
      }

      // Browser may give binary data as Blob; normalise to ArrayBuffer
      let buffer = event.data;
      if (buffer instanceof Blob) {
        buffer = await buffer.arrayBuffer();
      }

      const ticks = parseKiteBinary(buffer);
      ticks.forEach((t) => {
        if (t.instrument_token === instrument_token) {
          processTick(t.last_price);
        }
      });
    };

    return () => ws.close();
  }, [credentials, instrument_token]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <main className="flex-1 flex items-stretch justify-center px-0 sm:px-2 py-0 sm:py-2 pb-2">
        <div className="w-full max-w-6xl h-full flex flex-col">
          <div
            ref={chartRef}
            className="w-full flex-1 rounded-none sm:rounded-lg border border-slate-800 overflow-hidden"
            style={{ minHeight: 0 }}
          />
        </div>
      </main>
    </div>
  );
}

export default IndianChartMarket;

/* ======================
   Kite WS binary parser
   Format (from official docs):
   - First 2 bytes: number of packets (n)
   - Then n times:
       * 2 bytes: length (L) of this packet
       * L bytes: tick data
   For LTP mode, each tick’s first 8 bytes are:
     - 4 bytes: instrument_token (uint32)
     - 4 bytes: last_price (uint32, paise)
====================== */
function parseKiteBinary(buffer) {
  // Ensure we actually have an ArrayBuffer as required by DataView
  if (!(buffer instanceof ArrayBuffer)) {
    return [];
  }

  const view = new DataView(buffer);
  const ticks = [];
  if (buffer.byteLength < 2) return ticks;

  // First 2 bytes: number of packets
  const packetCount = view.getUint16(0);
  let offset = 2;

  for (let i = 0; i < packetCount; i++) {
    if (offset + 2 > buffer.byteLength) break;

    const packetLength = view.getUint16(offset);
    offset += 2;

    if (packetLength <= 0 || offset + packetLength > buffer.byteLength) break;

    const packetView = new DataView(buffer, offset, packetLength);
    offset += packetLength;

    // For LTP mode, first 8 bytes are token + last_price
    if (packetLength < 8) continue;

    const instrument_token = packetView.getUint32(0);
    const last_price = packetView.getUint32(4) / 100;

    ticks.push({ instrument_token, last_price });
  }

  return ticks;
}

import React, { useState, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';

const getTradingViewSymbol = (symbol) => {
  if (!symbol) return 'BTCUSD';
  if (typeof symbol === 'string') {
    return symbol.split('_')[0].toUpperCase() || 'BTCUSD';
  }
  const symbolName = symbol.SymbolName || symbol.ScriptName || symbol.symbol || 'BTCUSD';
  return symbolName.split('_')[0].toUpperCase() || 'BTCUSD';
};

export default function InlineChart({ symbol, exchangeType, onOpenIndianChart, className = '' }) {
  const [selectedTimeframe, setSelectedTimeframe] = useState('60');
  const [isLoading, setIsLoading] = useState(true);
  const containerRef = useRef(null);
  const widgetRef = useRef(null);
  const scriptRef = useRef(null);

  const isFX = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(exchangeType || '');
  const tradingViewSymbol = getTradingViewSymbol(symbol);

  const timeframes = [
    { label: '1m', value: '1' },
    { label: '5m', value: '5' },
    { label: '15m', value: '15' },
    { label: '1h', value: '60' },
    { label: '4h', value: '240' },
    { label: '1d', value: 'D' },
  ];

  const createWidget = () => {
    if (!containerRef.current || !window.TradingView) return;
    setIsLoading(false);
    try {
      const id = 'tradingview_inline_' + Date.now();
      containerRef.current.id = id;
      widgetRef.current = new window.TradingView.widget({
        autosize: true,
        symbol: tradingViewSymbol,
        interval: selectedTimeframe,
        theme: 'dark',
        container_id: id,
        hide_side_toolbar: true,
        allow_symbol_change: false,
        save_image: false,
        hideideas: true,
        studies: [],
        locale: 'en',
        toolbar_bg: '#0f172a',
        enable_publishing: false,
        hide_top_toolbar: false,
        hide_legend: false,
        withdateranges: true,
        range: '1M',
        height: 280,
        width: containerRef.current?.clientWidth || 400,
      });
    } catch (e) {
      setIsLoading(false);
    }
  };

  const initTradingView = () => {
    if (!containerRef.current || !symbol) return;
    containerRef.current.innerHTML = '';
    if (!scriptRef.current) {
      const script = document.createElement('script');
      script.src = 'https://s3.tradingview.com/tv.js';
      script.async = true;
      script.id = 'tradingview-inline-script';
      script.onload = () => createWidget();
      script.onerror = () => setIsLoading(false);
      document.head.appendChild(script);
      scriptRef.current = script;
    } else {
      if (window.TradingView) createWidget();
    }
  };

  useEffect(() => {
    if (!isFX || !symbol) return;
    setIsLoading(true);
    initTradingView();
    return () => {
      widgetRef.current = null;
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [isFX, tradingViewSymbol]);

  useEffect(() => {
    if (!isFX || !widgetRef.current || selectedTimeframe === undefined) return;
    if (containerRef.current) containerRef.current.innerHTML = '';
    widgetRef.current = null;
    setIsLoading(true);
    setTimeout(initTradingView, 100);
  }, [selectedTimeframe]);

  if (!isFX) {
    return (
      <div className={`rounded-xl overflow-hidden bg-slate-900 border border-slate-700/50 flex items-center justify-center ${className}`} style={{ height: 240 }}>
        {onOpenIndianChart ? (
          <button
            onClick={onOpenIndianChart}
            className="text-blue-400 hover:text-blue-300 text-sm font-medium py-2 px-4"
          >
            📈 Open Chart
          </button>
        ) : (
          <span className="text-slate-500 text-sm">Chart available for FX/Crypto</span>
        )}
      </div>
    );
  }

  return (
    <div className={`w-full max-w-full rounded-xl overflow-hidden bg-slate-900 border border-slate-700/50 ${className}`}>
      <div className="flex items-center justify-between gap-2 px-2 sm:px-3 py-2 border-b border-slate-700/50 overflow-hidden">
        <span className="text-xs font-medium text-slate-300 truncate">{tradingViewSymbol}</span>
        <div className="flex gap-1 flex-shrink-0 flex-wrap justify-end">
          {timeframes.map((tf) => (
            <button
              key={tf.value}
              onClick={() => setSelectedTimeframe(tf.value)}
              className={`px-2 py-1 text-[10px] rounded ${
                selectedTimeframe === tf.value ? 'bg-blue-600 text-white' : 'bg-slate-700/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>
      <div className="relative w-full" style={{ height: 240, minHeight: 200 }}>
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-900/90 z-10">
            <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
          </div>
        )}
        <div ref={containerRef} className="w-full h-full" style={{ minHeight: 240 }} />
      </div>
    </div>
  );
}

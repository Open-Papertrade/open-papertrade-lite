"use client";

import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import QuickSettings from "@/components/QuickSettings";
import AdvancedChart from "@/components/chart/AdvancedChart";
import { IndicatorId, ChartMode, Drawing } from "@/components/chart/types";
import { TimeRange, stockAPI } from "@/lib/api";
import { Search } from "lucide-react";
import { usePortfolio } from "@/context/PortfolioContext";

// The quick picks follow the account's market; crypto is open to both.
const IN_PRESET_SYMBOLS = [
  { symbol: "RELIANCE.NS", name: "Reliance Industries" },
  { symbol: "TCS.NS", name: "Tata Consultancy Services" },
  { symbol: "HDFCBANK.NS", name: "HDFC Bank" },
  { symbol: "INFY.NS", name: "Infosys" },
  { symbol: "ICICIBANK.NS", name: "ICICI Bank" },
  { symbol: "SBIN.NS", name: "State Bank of India" },
  { symbol: "BTC-USD", name: "Bitcoin" },
  { symbol: "ETH-USD", name: "Ethereum" },
];

const PRESET_SYMBOLS = [
  { symbol: "AAPL", name: "Apple Inc." },
  { symbol: "NVDA", name: "NVIDIA Corp." },
  { symbol: "MSFT", name: "Microsoft Corp." },
  { symbol: "TSLA", name: "Tesla Inc." },
  { symbol: "GOOGL", name: "Alphabet Inc." },
  { symbol: "META", name: "Meta Platforms" },
  { symbol: "AMZN", name: "Amazon.com Inc." },
  { symbol: "BTC-USD", name: "Bitcoin" },
  { symbol: "ETH-USD", name: "Ethereum" },
];

interface ChartLayout {
  timeframe: TimeRange;
  mode: ChartMode;
  indicators: IndicatorId[];
  drawings: Drawing[];
  logScale: boolean;
  compareSymbols: string[];
  showVolumeProfile: boolean;
  showNews: boolean;
}

const LAYOUT_KEY = (symbol: string) => `chart_layout_${symbol.toUpperCase()}`;

function loadLayout(symbol: string): Partial<ChartLayout> | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(LAYOUT_KEY(symbol));
    if (!raw) return undefined;
    return JSON.parse(raw) as ChartLayout;
  } catch {
    return undefined;
  }
}

function saveLayout(symbol: string, layout: ChartLayout) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAYOUT_KEY(symbol), JSON.stringify(layout));
  } catch {
    /* ignore */
  }
}

export default function ChartPage() {
  return (
    <Suspense>
      <ChartPageContent />
    </Suspense>
  );
}

function ChartPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const { market } = usePortfolio();
  const presets = market === "IN" ? IN_PRESET_SYMBOLS : PRESET_SYMBOLS;
  const [symbol, setSymbol] = useState("AAPL");
  const [symbolName, setSymbolName] = useState<string | undefined>(undefined);
  const [searchInput, setSearchInput] = useState("");
  const [layout, setLayout] = useState<Partial<ChartLayout> | undefined>(undefined);
  const [hydrated, setHydrated] = useState(false);

  // Hydrate from URL + localStorage only after mount so SSR and first client render match
  useEffect(() => {
    const urlSymbol = searchParams.get("symbol")?.toUpperCase();
    if (urlSymbol) setSymbol(urlSymbol);
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // With no symbol in the link and none picked yet, open on the account's market. The market
  // arrives after the first render, so this runs again when it does.
  const linkHadSymbol = useRef(Boolean(searchParams.get("symbol")));
  const symbolPicked = useRef(false);
  const pickSymbol = (next: string) => {
    symbolPicked.current = true;
    setSymbol(next);
  };
  useEffect(() => {
    if (linkHadSymbol.current || symbolPicked.current) return;
    setSymbol(market === "IN" ? IN_PRESET_SYMBOLS[0].symbol : PRESET_SYMBOLS[0].symbol);
  }, [market]);

  // Reload layout when symbol changes (client only)
  useEffect(() => {
    if (!hydrated) return;
    setLayout(loadLayout(symbol));
    // Only this symbol's answer may name it: an earlier one can arrive late.
    let current = true;
    stockAPI
      .getProfile(symbol)
      .then((p) => { if (current) setSymbolName(typeof p.name === "string" ? p.name : undefined); })
      .catch(() => { if (current) setSymbolName(undefined); });
    return () => { current = false; };
  }, [symbol, hydrated]);

  // Sync URL
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("symbol", symbol);
    router.replace(`/chart?${params.toString()}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const handleStateChange = useCallback(
    (state: ChartLayout) => {
      saveLayout(symbol, state);
    },
    [symbol]
  );

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchInput.trim()) {
      pickSymbol(searchInput.trim().toUpperCase());
      setSearchInput("");
    }
  };

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main gap-4">
        {/* Header */}
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h1 className="page-title">Chart Analysis</h1>
            <p className="page-sub">
              Multi-pane technical analysis with indicators, drawing tools, and saved layouts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <QuickSettings />
            <span className="w-px h-6 bg-rule mx-1 max-[60rem]:hidden" aria-hidden="true" />
            <form onSubmit={handleSearch} role="search" className="flex items-center gap-2 max-sm:w-full">
              <div className="relative max-sm:flex-1">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none"
                />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search symbol…"
                  aria-label="Search symbol"
                  className="field pl-9 w-44 max-sm:w-full"
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Load
              </button>
            </form>
          </div>
        </header>

        {/* Preset symbols: a one-of-many choice, so a segmented control */}
        <div className="seg flex-wrap self-start max-w-full" role="group" aria-label="Preset symbols">
          {presets.map((s) => (
            <button
              type="button"
              key={s.symbol}
              onClick={() => pickSymbol(s.symbol)}
              aria-pressed={symbol === s.symbol}
              className={`seg-item ${symbol === s.symbol ? "is-active" : ""}`}
            >
              {s.symbol}
            </button>
          ))}
        </div>

        {/* Chart: only mount after hydration so localStorage-derived state doesn't break SSR */}
        {hydrated ? (
          <AdvancedChart
            key={symbol}
            symbol={symbol}
            symbolName={symbolName}
            initialState={layout}
            onStateChange={handleStateChange}
            height={620}
          />
        ) : (
          <div className="panel" style={{ height: 620 }} />
        )}

        {/* Tip strip */}
        <div className="panel flex items-baseline gap-3 px-4 py-2.5 text-xs text-muted">
          <span className="font-semibold text-ink-2">Tip:</span>
          <span>
            Pick a drawing tool from the left toolbar, then tap or click two points on the chart:
            the first sets the start, the second finishes the line.{" "}
            <span className="[@media(pointer:coarse)]:hidden">Press <kbd>Esc</kbd> to cancel. </span>
            Layouts save for each symbol.
          </span>
        </div>
      </main>
    </div>
  );
}

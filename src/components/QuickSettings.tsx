"use client";

import { useState, useRef, useEffect } from "react";
import { Moon, Sun, Monitor, Globe2, ChevronDown, Check } from "lucide-react";
import { usePortfolio } from "@/context/PortfolioContext";
import { CURRENCY_SYMBOLS } from "@/lib/utils";

const CURRENCIES: { code: string; name: string }[] = [
  { code: "USD", name: "US Dollar" },
  { code: "EUR", name: "Euro" },
  { code: "GBP", name: "Pound Sterling" },
  { code: "INR", name: "Indian Rupee" },
  { code: "JPY", name: "Japanese Yen" },
  { code: "CAD", name: "Canadian Dollar" },
  { code: "AUD", name: "Australian Dollar" },
  { code: "CHF", name: "Swiss Franc" },
  { code: "CNY", name: "Chinese Yuan" },
  { code: "SGD", name: "Singapore Dollar" },
];

const MARKETS: { code: string; name: string }[] = [
  { code: "US", name: "United States" },
  { code: "IN", name: "India" },
];

const THEMES: { code: "DARK" | "LIGHT" | "AUTO"; label: string; icon: typeof Moon }[] = [
  { code: "DARK", label: "Dark", icon: Moon },
  { code: "LIGHT", label: "Light", icon: Sun },
  { code: "AUTO", label: "Auto", icon: Monitor },
];

export default function QuickSettings() {
  const { theme, applyTheme, currency, setCurrency, market, setMarket } = usePortfolio();

  const [openMenu, setOpenMenu] = useState<"theme" | "market" | "currency" | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const themeMeta = THEMES.find((t) => t.code === theme) ?? THEMES[0];
  const ThemeIcon = themeMeta.icon;
  const marketMeta = MARKETS.find((m) => m.code === market) ?? MARKETS[0];
  const currencySymbol = CURRENCY_SYMBOLS[currency] ?? currency;

  const trigger = "btn btn-secondary btn-sm gap-1.5 text-ink-2";
  const menu = "popover absolute top-full right-0 mt-1 p-1 z-50";

  return (
    // Under 60rem the bar's More sheet holds these as QuickSettingsInline, so headers drop them.
    <div ref={containerRef} className="flex items-center gap-1 max-[60rem]:hidden">
      {/* Theme */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === "theme" ? null : "theme")}
          title="Theme"
          aria-haspopup="menu"
          aria-expanded={openMenu === "theme"}
          className={trigger}
        >
          <ThemeIcon size={14} aria-hidden="true" />
          <span className="hidden md:inline">{themeMeta.label}</span>
          <ChevronDown size={12} aria-hidden="true" className="text-muted" />
        </button>
        {openMenu === "theme" && (
          <div role="menu" className={`${menu} w-36`}>
            {THEMES.map(({ code, label, icon: Icon }) => {
              const active = theme === code;
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  key={code}
                  onClick={() => {
                    applyTheme(code);
                    setOpenMenu(null);
                  }}
                  className="menu-item justify-between"
                >
                  <span className="flex items-center gap-2">
                    <Icon size={14} aria-hidden="true" />
                    {label}
                  </span>
                  {active && <Check size={14} aria-hidden="true" className="text-accent" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Market */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === "market" ? null : "market")}
          title="Market"
          aria-haspopup="menu"
          aria-expanded={openMenu === "market"}
          className={trigger}
        >
          <Globe2 size={14} aria-hidden="true" />
          <span className="text-ink">{marketMeta.code}</span>
          <ChevronDown size={12} aria-hidden="true" className="text-muted" />
        </button>
        {openMenu === "market" && (
          <div role="menu" className={`${menu} w-48`}>
            {MARKETS.map((m) => {
              const active = market === m.code;
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  key={m.code}
                  onClick={() => {
                    void setMarket(m.code);
                    setOpenMenu(null);
                  }}
                  className="menu-item justify-between"
                >
                  <span className="flex items-center gap-2">
                    <span className="w-6 text-xs font-semibold text-muted">{m.code}</span>
                    {m.name}
                  </span>
                  {active && <Check size={14} aria-hidden="true" className="text-accent" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Currency */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === "currency" ? null : "currency")}
          title="Currency"
          aria-haspopup="menu"
          aria-expanded={openMenu === "currency"}
          className={trigger}
        >
          <span className="font-bold text-ink leading-none">{currencySymbol.trim() || "$"}</span>
          <span>{currency}</span>
          <ChevronDown size={12} aria-hidden="true" className="text-muted" />
        </button>
        {openMenu === "currency" && (
          <div role="menu" className={`${menu} w-56 max-h-80 overflow-auto`}>
            {CURRENCIES.map((c) => {
              const active = currency === c.code;
              const sym = CURRENCY_SYMBOLS[c.code] ?? c.code;
              return (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  key={c.code}
                  onClick={() => {
                    void setCurrency(c.code);
                    setOpenMenu(null);
                  }}
                  className="menu-item justify-between min-h-11"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="w-6 text-sm font-semibold text-muted">{sym.trim() || c.code}</span>
                    <span className="flex flex-col">
                      <span className="text-sm font-semibold text-ink">{c.code}</span>
                      <span className="text-xs text-muted">{c.name}</span>
                    </span>
                  </span>
                  {active && <Check size={14} aria-hidden="true" className="text-accent" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The same three settings laid out for a phone's More sheet: every choice visible at once and
 * big enough to tap, with the system picker for the longer currency list.
 */
export function QuickSettingsInline() {
  const { theme, applyTheme, currency, setCurrency, market, setMarket } = usePortfolio();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span id="qs-theme" className="text-sm text-ink-2">Theme</span>
        <div className="seg" role="group" aria-labelledby="qs-theme">
          {THEMES.map(({ code, label, icon: Icon }) => (
            <button
              key={code}
              type="button"
              aria-pressed={theme === code}
              onClick={() => applyTheme(code)}
              className="seg-item min-h-9 px-3"
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span id="qs-market" className="text-sm text-ink-2">Market</span>
        <div className="seg" role="group" aria-labelledby="qs-market">
          {MARKETS.map((m) => (
            <button
              key={m.code}
              type="button"
              aria-pressed={market === m.code}
              onClick={() => void setMarket(m.code)}
              className="seg-item min-h-9 px-3"
            >
              {m.code === "IN" ? "India" : m.code}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <label htmlFor="qs-currency" className="text-sm text-ink-2">Currency</label>
        <select
          id="qs-currency"
          value={currency}
          onChange={(e) => void setCurrency(e.target.value)}
          className="field w-auto min-w-40"
        >
          {CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code}, {c.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

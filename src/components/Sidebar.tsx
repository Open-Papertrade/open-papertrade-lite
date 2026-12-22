"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  TrendingUp,
  Wallet,
  Repeat,
  History,
  Star,
  Settings,
  LogOut,
  CandlestickChart,
  Search,
  MoreHorizontal,
  X,
  FileBarChart,
  FlaskConical,
  Brain,
  FileSearch,
  Copy,
  Trophy,
  Users,
  Lock,
} from "lucide-react";
import { usePortfolio } from "@/context/PortfolioContext";
import { useAuth } from "@/context/AuthContext";
import { API_HOST } from "@/lib/api";
import { APP_CONFIG } from "@/config/app";
import SearchModal from "./SearchModal";
import { QuickSettingsInline } from "./QuickSettings";

const navItems = [
  { icon: <LayoutDashboard size={17} />, label: "Dashboard", href: "/" },
  { icon: <TrendingUp size={17} />, label: "Markets", href: "/markets" },
  { icon: <CandlestickChart size={17} />, label: "Charts", href: "/chart" },
  { icon: <Wallet size={17} />, label: "Portfolio", href: "/portfolio" },
  { icon: <Repeat size={17} />, label: "Trade", href: "/trade" },
  { icon: <History size={17} />, label: "History", href: "/history" },
  { icon: <Star size={17} />, label: "Watchlist", href: "/watchlist" },
  { icon: <Users size={17} />, label: "Friends", href: "/friends" },
];

// The full app's other features, in its menu order. Here each one is locked and
// links to the full app's pricing page.
const lockedItems = [
  { icon: <FileBarChart size={17} />, label: "Reports" },
  { icon: <FlaskConical size={17} />, label: "Backtesting" },
  { icon: <Brain size={17} />, label: "AI Coach" },
  { icon: <FileSearch size={17} />, label: "Filings Research" },
  { icon: <Copy size={17} />, label: "Copy Trading" },
  { icon: <Trophy size={17} />, label: "Leaderboard" },
];

const accountItem = { icon: <Settings size={17} />, label: "Account", href: "/account" };

// On a phone the bottom bar carries four destinations; the rest live in its More sheet.
const tabItems = [
  { icon: <LayoutDashboard size={20} />, label: "Home", href: "/" },
  { icon: <TrendingUp size={20} />, label: "Markets", href: "/markets" },
  { icon: <Repeat size={20} />, label: "Trade", href: "/trade" },
  { icon: <Wallet size={20} />, label: "Portfolio", href: "/portfolio" },
];
const moreItems = [
  ...navItems.filter((item) => !tabItems.some((tab) => tab.href === item.href)),
  accountItem,
];

function NavLink({ href, icon, label, active }: { href: string; icon: ReactNode; label: string; active: boolean }) {
  return (
    <Link href={href} className="nav-link" aria-current={active ? "page" : undefined}>
      {icon}
      <span>{label}</span>
    </Link>
  );
}

function LockedNavLink({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <a href={APP_CONFIG.fullAppUrl} className="nav-link nav-link-locked" title={`Get the full app to use ${label}`}>
      {icon}
      <span>{label}</span>
      <span className="sr-only">: in the full app, see plans</span>
      <Lock size={13} aria-hidden="true" className="nav-lock" />
    </a>
  );
}

function Wordmark() {
  return (
    <Link href="/" aria-label="Open Papertrade, dashboard" className="flex items-center gap-2 shrink-0 rounded-sm">
      <img src="/logo.png" alt="" width={28} height={28} className="shrink-0" />
      <span className="wordmark">
        OPEN <span className="wordmark-accent">PAPERTRADE</span>
      </span>
    </Link>
  );
}

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = usePortfolio();
  const { logout } = useAuth();
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  // The More sheet closes on a link, on Escape and on a tap outside it; while open the page
  // behind it stays still, and focus moves into it and back to More after.
  useEffect(() => {
    if (!moreOpen) return;
    const button = moreButton.current;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      root.style.overflow = overflow;
      button?.focus();
    };
  }, [moreOpen]);

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  // Match whole path segments, so /trader/... does not light up Trade.
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const moreIsCurrent = moreItems.some((item) => isActive(item.href));

  const links = (
    <>
      {navItems.map((item) => (
        <NavLink key={item.href} href={item.href} icon={item.icon} label={item.label} active={isActive(item.href)} />
      ))}
      <div role="group" aria-label="In the full app" className="nav-list">
        <span className="nav-group-label" aria-hidden="true">In the full app</span>
        {lockedItems.map((item) => (
          <LockedNavLink key={item.label} icon={item.icon} label={item.label} />
        ))}
      </div>
      <NavLink href={accountItem.href} icon={accountItem.icon} label={accountItem.label} active={isActive(accountItem.href)} />
    </>
  );

  const account = (
    <div className="flex items-center gap-2 pt-3 border-t border-rule shrink-0">
      <Link href="/account" className="flex items-center gap-3 flex-1 min-w-0 rounded-md p-1 -m-1 hover:bg-paper-3 transition-colors">
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl.startsWith("http") ? user.avatarUrl : `${API_HOST}${user.avatarUrl}`}
            alt={user.name}
            width={32}
            height={32}
            className="w-8 h-8 rounded-full object-cover shrink-0"
          />
        ) : (
          <span className="avatar w-8 h-8" aria-hidden="true">{user.initials}</span>
        )}
        <span className="flex flex-col flex-1 min-w-0">
          <span className="text-sm font-medium text-ink truncate">{user.name}</span>
          <span className="text-xs text-muted truncate">{user.email}</span>
        </span>
      </Link>
      <button
        type="button"
        onClick={handleLogout}
        title="Sign out"
        aria-label="Sign out"
        className="btn btn-ghost btn-icon hover:text-down"
      >
        <LogOut size={16} />
      </button>
    </div>
  );

  return (
    <>
      {/* Desktop: the sidebar. Under 60rem it gives way to the bar below. */}
      <aside className="sidebar">
        <div className="px-2">
          <Wordmark />
        </div>
        <nav aria-label="Main" className="nav-list flex-1 min-h-0 overflow-y-auto">
          {links}
        </nav>
        {account}
      </aside>

      {/* Phone and narrow windows: a top bar with search, and the bottom bar Android apps use. */}
      <header className="mobile-bar">
        <Wordmark />
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label="Search stocks and crypto"
          className="btn btn-ghost btn-icon mobile-bar-search"
        >
          <Search size={19} aria-hidden="true" />
        </button>
      </header>

      <nav aria-label="Main" className="tab-bar">
        {tabItems.map((item) => (
          <Link key={item.href} href={item.href} className="tab-bar-item" aria-current={isActive(item.href) ? "page" : undefined}>
            {item.icon}
            <span>{item.label}</span>
          </Link>
        ))}
        <button
          ref={moreButton}
          type="button"
          onClick={() => setMoreOpen((open) => !open)}
          aria-expanded={moreOpen}
          aria-controls="more-sheet"
          className={`tab-bar-item${moreIsCurrent ? " is-current" : ""}`}
        >
          <MoreHorizontal size={20} />
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="sheet-layer">
          <div className="sheet-scrim scrim" aria-hidden="true" onClick={() => setMoreOpen(false)} />
          <div
            id="more-sheet"
            ref={sheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby="more-sheet-title"
            tabIndex={-1}
            className="sheet"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) setMoreOpen(false);
            }}
          >
            <div className="flex items-center justify-between gap-3 mb-2">
              <h2 id="more-sheet-title" className="panel-title">More</h2>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label="Close" className="btn btn-ghost btn-icon -mr-2">
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="More pages" className="nav-list">
              {moreItems.map((item) => (
                <NavLink key={item.href} href={item.href} icon={item.icon} label={item.label} active={isActive(item.href)} />
              ))}
            </nav>
            <section aria-labelledby="more-settings" className="sheet-section">
              <h3 id="more-settings" className="nav-group-label px-0">Display</h3>
              <QuickSettingsInline />
            </section>
            <section aria-label="In the full app" className="sheet-section nav-list">
              <span className="nav-group-label px-0" aria-hidden="true">In the full app</span>
              {lockedItems.map((item) => (
                <LockedNavLink key={item.label} icon={item.icon} label={item.label} />
              ))}
            </section>
            <div className="sheet-section">{account}</div>
          </div>
        </div>
      )}

      <SearchModal isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}

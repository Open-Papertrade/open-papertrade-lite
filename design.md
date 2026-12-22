# Design: Open Papertrade

The locked system. Every Hallmark run reads this first and every screen shares it. Change it on purpose; the file is the rule.

## System
- Genre: modern-minimal
- Shape of the first page: app screen (the sidebar shell; under 60rem a top bar and a bottom bar, see Phones)
- Theme: brand (the Open Papertrade orange and wordmark, re-derived; warm graphite neutrals)
- Axes: dark/grotesk-sans/warm · posture: restrained · modes: dark (default) and light (`html.light`)

## Tokens
`src/app/tokens.css` is the source of truth; Tailwind reads it, so every role is also a utility (`bg-paper-2`, `text-muted`, `border-rule`, `text-up`). The roles:
```css
:root {
  --color-paper: oklch(16.5% 0.006 60);  --color-paper-2: oklch(19.8% 0.007 60);  --color-paper-3: oklch(23.5% 0.008 60);
  --color-ink: oklch(94.5% 0.006 75);  --color-ink-2: oklch(80% 0.008 70);  --color-muted: oklch(66% 0.01 65);
  --color-rule: oklch(29% 0.008 60);  --color-rule-2: oklch(40% 0.009 60);  --color-field: oklch(52% 0.01 60);
  --color-accent: oklch(68.4% 0.211 40.6);  --color-accent-ink: oklch(16.5% 0.006 60);  --color-focus: oklch(74% 0.18 44);
  --color-up: oklch(76% 0.15 152);  --color-down: oklch(70% 0.18 22);  --color-warn: oklch(80% 0.13 80);
  --font-body: Archivo;  --font-display: Archivo at font-stretch 112.5%;  --font-outlier: DM Mono (the wordmark only);
  --radius-card: 6px;  --radius-control: 4px;  --radius-pill: 999px;  --rule-hair: 1px;  --shadow-card: none;
}
```
The spacing scale, the type scale (ratio 1.2 from 16px; app body text 14px), the easings and the durations are the scaffold's and live in `tokens.css`. Canvas charts read the same tokens through `src/lib/theme.ts` (`color()`, `chartColors()`, `useChartColors()`); never a hex in a chart.

## Rules
- The accent marks three things only: the primary action, the current selection, and state. Never a heading, an icon tile, a figure or a label.
- Up and down colours belong to signed figures and candles. A label is never dyed with them.
  - One exception, in the order ticket (the signature): the chosen side of the Buy/Sell toggle fills with up or down. It is the one control whose meaning is direction, and traders read it by colour before they read the word. Everywhere else a trade's side prints in a neutral tag ("Buy", "Sell"); the signed amount beside it carries the colour.
- Surfaces step up: the page (`paper`), a panel (`.panel`, `paper-2` with a hairline), a well inside it (`paper`, no edge). No shadow on a panel; `--shadow-pop` lifts popovers and dialogs only. No card inside a card: a set of tiles inside a panel is a `.tile-grid`, split by hairlines with no box per tile.
- A row of headline figures is one `.stat-strip` of `.stat` cells (`MetricCard` renders one), two-up on a phone.
- Figures are tabular (`tabular-nums`); headline figures use `.figure-lg`. No monospace for figures or labels.
- Labels, table heads and tags are sentence case and untracked, a step smaller (`.label`, `text-xs`).
- Page titles use `.page-title`; panel titles use `.panel-title`. No serif, no italic.
- Charts: the series ramp `--color-series-1..6` in order; gridlines in `rule`; text in `ink`/`muted`.

## Controls
- Primary: `.btn .btn-primary` (accent fill, accent-ink text), 4px radius, 38px tall; one per screen, dialogs counted apart.
- Secondary: `.btn .btn-secondary` (hairline outline); quiet: `.btn .btn-ghost`; destructive: `.btn .btn-danger`; compact: `.btn-sm` (32px); icon: `.btn-icon`.
- Fields: `.field` with a constant 1px border in `field`; focus is an inset outline, never a border change. A field matches the button beside it.
- Choice: `.seg` with `.seg-item.is-active`; tabs: `.tabs` with `.tab.is-active` (a 2px accent underline).
- Every control has a visible `:focus-visible` ring (2px `focus`), set once in `base.css`. Never `outline-none` without a replacement.

## Phones (under 60rem, and the Android app)
- A top bar carries the wordmark and search. A bottom bar carries Home, Markets, Trade, Portfolio and More; the current tab is ink with an accent icon. More opens a sheet from the bottom with the other pages, the display settings (theme, market, currency), the full app's locked features and sign-out.
- Page headers drop what the bars already hold: the display settings, the search button and the default New Trade link. Under 40rem the page subtitle goes too.
- Nothing scrolls sideways. A table that can't fit becomes two-line rows (History), or folds a column into another (Markets: the change under the price). A hover-only control never takes room on a phone.
- Fixed layers clear the bottom bar and the system's gesture area (`env(safe-area-inset-bottom)`): page padding, toasts, the sheet.

## Motion
- Character: brisk and still. State changes only: `--dur-micro` (120ms) for colour, `--dur-short` (220ms) for opening. Never `transition-all`, never width or height. Under reduced motion everything ends at once.

## Exports
`src/app/tokens.css` in this project. Tailwind v4 reads it directly as an `@theme static` block.

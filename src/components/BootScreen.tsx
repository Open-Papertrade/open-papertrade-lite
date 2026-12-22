"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { PUBLIC_PATHS, useAuth } from "@/context/AuthContext";
import { usePortfolio } from "@/context/PortfolioContext";

// What the app is doing while the screen shows, and how far along the trace each step gets.
const STEPS = [
  { text: "Checking your session", from: 0, to: 0.36 },
  { text: "Loading your portfolio", from: 0.36, to: 0.74 },
  { text: "Getting today's prices", from: 0.74, to: 1 },
];
const FOLD_MS = 1000; // the fold (CSS, from the first paint) always finishes before the dart can leave
const LEAVE_MS = 720; // the take-off and the dissolve
const GIVE_UP_MS = 15000; // never hold the app back longer than this
// Today's first ticks: the trace draws along this as loading gets further.
const TRACE = "M1 21 L9 18 L16 20 L25 14 L33 16 L42 12.5 L50 14.5 L60 9.5 L69 11.5 L78 7.5 L88 10 L97 6 L106 8 L116 4 L124 5.5 L131 2";

type Phase = "folding" | "waiting" | "leaving" | "gone";

/**
 * The start-up screen. It is in the server-rendered page, so the fold starts with the first paint, and
 * it covers the app until the session is checked and the account and prices have loaded (or 15 s
 * pass). It shows once per page load, on the signed-in pages; a signed-out visitor sees it hand over
 * to the sign-in page.
 */
export default function BootScreen() {
  const pathname = usePathname();
  const { isLoading: authLoading, user } = useAuth();
  const { startup } = usePortfolio();
  const [phase, setPhase] = useState<Phase>(() => (PUBLIC_PATHS.includes(pathname) ? "gone" : "folding"));
  const [timedOut, setTimedOut] = useState(false);
  const trace = useRef<SVGPathElement>(null);
  const dot = useRef<SVGCircleElement>(null);

  const step = authLoading || !user ? 0 : !startup.account ? 1 : 2;
  const ready =
    timedOut || (!authLoading && (PUBLIC_PATHS.includes(pathname) || (!!user && startup.account && startup.prices)));

  // The drawing loop reads these without restarting.
  const live = useRef({ step: 0, stepAt: 0, ready: false, folded: false });
  useEffect(() => {
    if (live.current.step !== step) live.current = { ...live.current, step, stepAt: performance.now() };
  }, [step]);
  useEffect(() => {
    live.current.ready = ready;
  }, [ready]);
  useEffect(() => {
    live.current.folded = phase !== "folding";
  }, [phase]);

  // The fold runs in CSS from the first paint; it's done FOLD_MS after that.
  useEffect(() => {
    if (phase !== "folding") return;
    const paint = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? performance.now();
    const timer = setTimeout(() => setPhase("waiting"), Math.max(0, paint + FOLD_MS - performance.now()));
    return () => clearTimeout(timer);
  }, [phase]);

  const showing = phase === "folding" || phase === "waiting";
  useEffect(() => {
    if (!showing) return;
    const timer = setTimeout(() => setTimedOut(true), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [showing]);

  // The trace: within a step it creeps toward the step's end but never reaches it, so it never looks
  // stuck; once the app is ready it runs to the end, and then the dart leaves.
  useEffect(() => {
    const path = trace.current;
    const tip = dot.current;
    if (!showing || !path || !tip) return;
    const length = path.getTotalLength();
    path.style.strokeDasharray = `${length}`;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let shown = 0;
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const { step: i, stepAt, ready: isReady, folded } = live.current;
      const s = STEPS[i];
      const finishing = isReady && folded;
      const target = finishing ? 1 : s.from + (s.to - s.from) * 0.85 * (1 - Math.exp(-(now - stepAt) / 900));
      const dt = now - last;
      last = now;
      shown = still ? target : shown + (target - shown) * Math.min(1, dt / (finishing ? 90 : 160));
      path.style.strokeDashoffset = `${length * (1 - shown)}`;
      const point = path.getPointAtLength(length * shown);
      tip.setAttribute("cx", String(point.x));
      tip.setAttribute("cy", String(point.y));
      if (finishing && shown > 0.995) {
        setPhase("leaving");
        return;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [showing]);

  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = setTimeout(() => setPhase("gone"), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  if (phase === "gone") return null;

  return (
    <div className={`boot keep-motion${phase !== "folding" ? " is-folded" : ""}${phase === "leaving" ? " is-gone" : ""}`}>
      {/* Without scripting the app can't run, so the screen mustn't stay over it. */}
      <noscript dangerouslySetInnerHTML={{ __html: "<style>.boot{display:none}</style>" }} />
      <div className="boot-stack">
        <div className="boot-launch" aria-hidden="true">
          <div className="boot-dart">
            <span className="boot-crease" />
            <span className="boot-facet boot-facet-l" />
            <span className="boot-facet boot-facet-r" />
          </div>
        </div>
        <div className="boot-shadow" aria-hidden="true" />
        <p className="wordmark boot-wordmark">
          OPEN <span className="wordmark-accent">PAPERTRADE</span>
        </p>
        <svg className="boot-trace" width="132" height="26" viewBox="0 0 132 26" aria-hidden="true">
          <path className="boot-trace-track" d={TRACE} />
          <path ref={trace} className="boot-trace-done" d={TRACE} strokeDasharray="1000" strokeDashoffset="1000" />
          <circle ref={dot} r="2.5" cx="1" cy="21" />
        </svg>
        <p className="boot-status" role="status" aria-live="polite">
          {/* A new key per step remounts the text, so each step fades in. */}
          <span key={step} className="boot-status-text">
            {STEPS[step].text}
          </span>
        </p>
      </div>
    </div>
  );
}

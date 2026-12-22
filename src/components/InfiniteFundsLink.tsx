import { APP_CONFIG } from "@/config/app";

/** "Want infinite funds?": the full app's plans, where buying power has no limit. */
export default function InfiniteFundsLink({ className = "" }: { className?: string }) {
  return (
    <a
      href={APP_CONFIG.fullAppUrl}
      className={`text-xs font-medium text-accent rounded-sm hover:underline focus-visible:underline underline-offset-4 ${className}`}
    >
      Want infinite funds?
      <span className="sr-only"> See the full app&apos;s plans</span>
    </a>
  );
}

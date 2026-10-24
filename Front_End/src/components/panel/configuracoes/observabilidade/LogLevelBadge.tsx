import type { LogLevel } from "@backend/lib/observability/types";

/** Classes Tailwind do "pill" de severidade — mesmo padrão de
 *  `PRIORITY_STYLES`/`TICKET_STATUS_STYLES` (`Back_end/src/lib/tickets/types.ts`). */
const LOG_LEVEL_STYLES: Record<LogLevel, string> = {
  INFO: "bg-white/10 text-navy-100/50",
  WARN: "bg-amber-500/15 text-amber-300",
  ERROR: "bg-orange-500/15 text-orange-300",
  CRITICAL: "bg-red-500/15 text-red-300",
};

export function LogLevelBadge({ level }: { level: LogLevel }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LOG_LEVEL_STYLES[level]}`}
    >
      {level}
    </span>
  );
}

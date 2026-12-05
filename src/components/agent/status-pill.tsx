import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toneClasses, type StatusTone } from "@/lib/agent-status";

/**
 * The rounded pill used for process state and activity. The tone → colour
 * mapping is not re-declared here: `toneClasses` in `src/lib/agent-status.ts`
 * is the single source.
 */
export interface StatusPillProps {
  tone: StatusTone;
  /** Draw the small solid dot before the label. */
  dot?: boolean;
  /** Pulse the dot — for transient states like `creating`. */
  pulse?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function StatusPill({
  tone,
  dot = false,
  pulse = false,
  children,
  className,
  title,
}: StatusPillProps) {
  return (
    <Badge variant="outline" title={title} className={cn(toneClasses[tone].soft, className)}>
      {dot && (
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 flex-none rounded-full",
            toneClasses[tone].dot,
            pulse && "animate-pulse",
          )}
        />
      )}
      {children}
    </Badge>
  );
}

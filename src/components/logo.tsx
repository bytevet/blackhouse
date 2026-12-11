import { cn } from "@/lib/utils";

/**
 * The brand mark — a rounded primary square holding a monospace "B".
 *
 * Painted with the primary token rather than `currentColor`, because the mark
 * is a fixed brand object: it should not recolour to whatever text tone it
 * happens to sit next to.
 */
export function LogoMark({ size = 38, className }: { size?: number; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid flex-none place-items-center bg-primary font-bold text-primary-foreground",
        className,
      )}
      // Sized from the prop: the mark scales its radius and glyph with it.
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.26),
        fontSize: Math.round(size * 0.45),
      }}
    >
      B
    </div>
  );
}

/**
 * Mark + wordmark + host line. The subtitle is the deployment's own hostname:
 * Blackhouse is self-hosted, and which box you are signed in to is the one
 * piece of context the brand block can usefully carry.
 */
export function Logo({ size = 38 }: { size?: number }) {
  const host = typeof window === "undefined" ? "" : window.location.host;
  return (
    <div className="flex items-center gap-3">
      <LogoMark size={size} />
      <div>
        <div className="text-base font-bold tracking-tight">Blackhouse</div>
        <div className="mt-px text-xs text-muted-foreground">
          self-hosted{host ? ` · ${host}` : ""}
        </div>
      </div>
    </div>
  );
}

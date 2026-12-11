import type { ReactNode } from "react";
import { Link } from "react-router";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { LanguageSwitcher } from "@/components/language-switcher";

/**
 * The strip at the very top of every full-page screen.
 *
 * It exists because there were three of these — on `/agents`, on `/settings/*`
 * and on `/agents/:id` — hand-rolled separately and drifted apart. Their
 * paddings were `11px 20px`, `11px 20px` and `10px 18px`, so the content below
 * them moved by a pixel or two as you navigated, and only two of the three
 * carried the language switcher. One of them re-implemented `ThemeToggle` as a
 * bare button, so the control changed shape between screens as well.
 *
 * Height comes from `--bh-header-h` rather than from padding, so every screen's
 * first row of content starts on the same line no matter what the bar contains
 * — a breadcrumb, a channel title, or a taller control.
 */

export interface Crumb {
  label: ReactNode;
  /** Omit on the last crumb — the page you are already on is not a link. */
  to?: string;
}

export interface AppHeaderProps {
  /**
   * Left-most "go back" affordance, rendered with a chevron. Separate from
   * `crumbs` because it is the escape hatch, not a position in the trail.
   */
  back?: { label: ReactNode; to: string };
  crumbs?: Crumb[];
  /** Extra controls, placed before the language and theme toggles. */
  actions?: ReactNode;
  /**
   * Drop the language/theme toggles — for a screen that already carries them
   * elsewhere. They are on by default so a screen cannot forget them.
   */
  hideGlobalActions?: boolean;
  children?: ReactNode;
}

export function AppHeader({
  back,
  crumbs = [],
  actions,
  hideGlobalActions = false,
  children,
}: AppHeaderProps) {
  return (
    <header className="flex h-(--bh-header-h) flex-none items-center gap-2.5 overflow-x-auto border-b bg-muted/40 px-3 text-sm md:px-5">
      {back && (
        <Link
          to={back.to}
          className="flex shrink-0 items-center gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" aria-hidden="true" />
          {back.label}
        </Link>
      )}

      {crumbs.map((crumb, i) => (
        <span key={i} className="contents">
          {(back || i > 0) && (
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
          )}
          {crumb.to ? (
            <Link to={crumb.to} className="shrink-0 hover:underline underline-offset-2">
              {crumb.label}
            </Link>
          ) : (
            // The trailing crumb is the current page. Bolder, and not a link.
            <span className="shrink-0 font-semibold">{crumb.label}</span>
          )}
        </span>
      ))}

      {children}

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {actions}
        {!hideGlobalActions && (
          <>
            <LanguageSwitcher />
            <ThemeToggle />
          </>
        )}
      </div>
    </header>
  );
}

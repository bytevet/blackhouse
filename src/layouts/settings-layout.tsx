import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  GridViewIcon,
  Key01Icon,
  MailAdd01Icon,
  PackageIcon,
  ShieldCheckIcon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { AppHeader } from "@/components/app-header";
import { cn } from "@/lib/utils";
import { useIsAdmin } from "@/lib/use-role";

interface NavEntry {
  to: string;
  /** Literal, not `string`, so `t()` keeps checking these against `en.json`. */
  labelKey: `settings.nav.${
    | "blueprints"
    | "runtimes"
    | "egress"
    | "members"
    | "invites"
    | "credentials"
    | "profile"}`;
  icon: typeof GridViewIcon;
  /** Hidden from members: the page reads an admin-only API. */
  admin?: boolean;
}

const NAV: NavEntry[] = [
  {
    to: "/settings/blueprints",
    labelKey: "settings.nav.blueprints",
    icon: GridViewIcon,
    admin: true,
  },
  { to: "/settings/runtimes", labelKey: "settings.nav.runtimes", icon: PackageIcon },
  { to: "/settings/egress", labelKey: "settings.nav.egress", icon: ShieldCheckIcon, admin: true },
  { to: "/settings/members", labelKey: "settings.nav.members", icon: UserGroupIcon, admin: true },
  { to: "/settings/invites", labelKey: "settings.nav.invites", icon: MailAdd01Icon, admin: true },
  {
    to: "/settings/credentials",
    labelKey: "settings.nav.credentials",
    icon: Key01Icon,
    admin: true,
  },
  { to: "/settings/profile", labelKey: "settings.nav.profile", icon: UserIcon },
];

/**
 * Workspace settings shell: a top bar back to the channels, a section rail,
 * and the outlet.
 *
 * The rail is a `<nav>` of `NavLink`s rather than `Tabs`: these are real routes
 * with their own URLs, and a tablist would misdescribe them to assistive tech
 * as views of one page.
 *
 * On mobile the rail collapses into a horizontally scrolling strip above the
 * content; from `md` up it is a vertical rail as wide as the channel rail.
 */
export function SettingsLayout() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const nav = NAV.filter((entry) => isAdmin || !entry.admin);

  return (
    <div className="flex size-full flex-col overflow-hidden bg-background text-foreground">
      <AppHeader
        back={{ label: t("settings.backToWorkspace"), to: "/channels" }}
        crumbs={[{ label: t("settings.title") }]}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label={t("settings.title")}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border p-2 md:w-(--bh-rail-w) md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 md:p-3"
        >
          <div className="hidden px-2.5 pt-1 pb-2 text-xs tracking-wider text-muted-foreground uppercase md:block">
            {t("settings.workspace")}
          </div>
          {nav.map((entry) => (
            <NavLink
              key={entry.to}
              to={entry.to}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  isActive
                    ? "bg-muted font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )
              }
            >
              <HugeiconsIcon icon={entry.icon} className="size-4" />
              <span>{t(entry.labelKey)}</span>
            </NavLink>
          ))}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto px-4 pt-6 pb-16 md:px-6">
          {/* Centred like the roster's column. Forms are narrower than a card
              grid, but both panes should hang their content the same way —
              left-hugging here and centred there read as a layout bug. */}
          <div className="mx-auto max-w-4xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

/**
 * Title + blurb + optional action, shared by every settings section so the
 * four screens keep one rhythm. Exported from the layout rather than from a
 * components file because it is meaningless outside it.
 */
export function SettingsHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-[1_1_320px]">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 max-w-xl text-sm leading-normal text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

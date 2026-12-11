import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Notification01Icon, NotificationOff01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDesktopNotifications } from "@/lib/notify";
import { cn } from "@/lib/utils";

/**
 * The one control that asks for notification permission — on click, never on
 * load. On: a bell. Off or blocked: a struck bell, and the tooltip says which.
 * Absent where the browser has no Notification API at all.
 */
export function NotificationsToggle({
  side = "top",
  className,
}: {
  side?: "top" | "right";
  className?: string;
}) {
  const { t } = useTranslation();
  const { permission, active, enable, disable } = useDesktopNotifications();
  if (permission === "unsupported") return null;

  const blocked = permission === "denied";
  const label = active
    ? t("notifications.disable")
    : blocked
      ? t("notifications.blocked")
      : t("notifications.enable");

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // A blocked permission can only be changed in the browser's own
          // settings, so the button stays focusable (for the tooltip) but does
          // nothing.
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={active}
            aria-disabled={blocked || undefined}
            onClick={() => {
              if (blocked) return;
              if (active) disable();
              else void enable();
            }}
            className={cn(
              "text-muted-foreground hover:bg-sidebar-accent",
              active && "text-foreground",
              className,
            )}
          />
        }
      >
        <HugeiconsIcon icon={active ? Notification01Icon : NotificationOff01Icon} />
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-60">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

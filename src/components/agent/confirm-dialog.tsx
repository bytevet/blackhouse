import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { toneClasses, type StatusTone } from "@/lib/agent-status";

/**
 * Confirmation for the three actions on this page that destroy something a
 * user cannot get back: stopping (kills the live TUI session and the current
 * turn), restarting (same, plus a cold start), and destroying (the filesystem
 * as well).
 *
 * `consequence` is a separate slot from `description` on purpose. The
 * description says what the button does; the consequence strip says what you
 * lose, in the tone of the loss. A stop dialog that only says "Stop @scout?"
 * is not a confirmation, it is a speed bump.
 */
export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** The strip above the buttons — what is irreversibly lost. */
  consequence?: ReactNode;
  tone?: StatusTone;
  confirmLabel: string;
  cancelLabel?: string;
  /** Disables the confirm button while the call is in flight. */
  busy?: boolean;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  consequence,
  tone = "danger",
  confirmLabel,
  cancelLabel = "Cancel",
  busy = false,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {consequence && (
          <Alert
            variant={tone === "danger" ? "destructive" : "default"}
            className={cn(tone !== "danger" && toneClasses[tone].soft)}
          >
            <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
            <AlertDescription className={cn(tone !== "danger" && "text-current")}>
              {consequence}
            </AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <Button
            variant={tone === "danger" ? "destructive" : "default"}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy && <Spinner />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

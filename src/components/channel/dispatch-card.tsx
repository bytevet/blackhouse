import { useEffect, useState } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  FlashIcon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toneClasses, type StatusTone } from "@/lib/agent-status";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { countdown } from "./format";
import type { DispatchView } from "./types";

/**
 * Agent→agent dispatch: **a decision, not a notification.**
 *
 * Every visual choice here follows from that. It sits on the warning tone
 * so it reads as a hold rather than a toast; the icon pulses because something
 * is waiting on you; the expiry is a visible countdown because a request that
 * silently rots is worse than one that is refused. Approve / Edit & approve /
 * Deny are all inline — editing before approving is one move, not a modal.
 *
 * Once resolved it **collapses to a quiet one-liner**. The decision has been
 * made; from then on it is history, and history has to stay skimmable.
 *
 * With channel auto-approve on, the card still renders — in the info tone, as
 * an after-the-fact record. Auto-approve removes the *hold*, not the *record*.
 */

type Visual = {
  /** `accent` marks an edit in progress — a person's action, not a state. */
  tone: StatusTone | "accent";
  icon: IconSvgElement;
  eyebrow: string;
  pulse: boolean;
};

/** Tinted surface + foreground for a visual's tone. Status tones come from THE mapping. */
function toneOf(tone: Visual["tone"]): { text: string; soft: string } {
  if (tone === "accent") {
    return { text: "text-primary", soft: "bg-primary/5 text-primary border-primary/30" };
  }
  return toneClasses[tone];
}

function visualFor(dispatch: DispatchView, editing: boolean, expired: boolean): Visual {
  if (editing) {
    return {
      tone: "accent",
      icon: PencilEdit02Icon,
      eyebrow: "Editing prompt · agent dispatch",
      pulse: false,
    };
  }
  if (dispatch.autoApproved) {
    return {
      tone: "info",
      icon: FlashIcon,
      eyebrow: "Auto-approved · agent dispatch",
      pulse: false,
    };
  }
  switch (expired ? "expired" : dispatch.status) {
    case "approved":
      return {
        tone: "success",
        icon: Tick02Icon,
        eyebrow: "Approved · agent dispatch",
        pulse: false,
      };
    case "denied":
      return {
        tone: "danger",
        icon: Cancel01Icon,
        eyebrow: "Denied · agent dispatch",
        pulse: false,
      };
    case "expired":
      return {
        tone: "neutral",
        icon: Clock01Icon,
        eyebrow: "Expired · agent dispatch",
        pulse: false,
      };
    default:
      return {
        tone: "warning",
        icon: Alert02Icon,
        eyebrow: "Approval required · agent dispatch",
        pulse: true,
      };
  }
}

export function DispatchCard({
  dispatch,
  onApprove,
  onDeny,
  onExpire,
}: {
  dispatch: DispatchView;
  /** Called with the final prompt — edited or verbatim. */
  onApprove?: (prompt: string) => void;
  onDeny?: () => void;
  /** Fired once when the countdown crosses zero, so the caller can persist it. */
  onExpire?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(dispatch.prompt);
  const [remaining, setRemaining] = useState(() => dispatch.expiresAt.getTime() - Date.now());

  const pending = dispatch.status === "pending" && !dispatch.autoApproved;
  const expired = pending && remaining <= 0;

  // A countdown that only ticks while it means something.
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(() => {
      setRemaining(dispatch.expiresAt.getTime() - Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [pending, dispatch.expiresAt]);

  useEffect(() => {
    if (expired) onExpire?.();
  }, [expired, onExpire]);

  const visual = visualFor(dispatch, editing, expired);
  const tone = toneOf(visual.tone);
  const resolved = !pending || expired;
  const shownPrompt = dispatch.approvedPrompt ?? dispatch.prompt;

  return (
    <div className="flex gap-3 px-2 py-2.5">
      <div className="flex w-[38px] shrink-0 justify-center">
        <span
          className={cn(
            "grid size-8 place-items-center rounded-full border",
            tone.soft,
            visual.pulse && "animate-pulse",
          )}
        >
          <HugeiconsIcon icon={visual.icon} className="size-4" />
        </span>
      </div>

      <div className={cn("min-w-0 flex-1 overflow-hidden rounded-xl border", tone.soft)}>
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 px-3.5",
            resolved ? "py-2" : "pt-2.5 pb-1.5",
          )}
        >
          <span className="text-[10px] font-bold tracking-wide uppercase">{visual.eyebrow}</span>
          {pending && !expired && (
            <span
              className={cn("ml-auto flex items-center gap-1 text-xs", toneClasses.warning.text)}
            >
              <HugeiconsIcon icon={Clock01Icon} className="size-3" />
              expires in {countdown(remaining)}
            </span>
          )}
          {resolved && (
            <span className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <b className="font-semibold text-foreground">@{dispatch.fromHandle}</b>
              <HugeiconsIcon icon={ArrowRight01Icon} className="size-3.5" />
              <b className="font-semibold text-foreground">@{dispatch.toHandle}</b>
            </span>
          )}
        </div>

        {resolved ? (
          <ResolvedLine
            dispatch={dispatch}
            expired={expired}
            prompt={shownPrompt}
            toneText={tone.text}
          />
        ) : (
          <div className="px-3.5 pt-0.5 pb-3 text-foreground">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <b className="font-bold">@{dispatch.fromHandle}</b>
              <HugeiconsIcon icon={ArrowRight01Icon} className="size-4 text-muted-foreground" />
              <b className="font-bold">@{dispatch.toHandle}</b>
              <span className="text-muted-foreground">wants to delegate</span>
            </div>

            {editing ? (
              <>
                <div className="mb-1 text-[10.5px] tracking-wide text-muted-foreground uppercase">
                  Edit prompt before dispatch
                </div>
                <Textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  rows={3}
                  aria-label="Dispatch prompt"
                  className="bg-background"
                />
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => onApprove?.(draft)}>
                    Approve edited
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDraft(dispatch.prompt);
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-lg border bg-background px-3 py-2.5 text-xs leading-relaxed wrap-anywhere">
                  {dispatch.prompt}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => onApprove?.(dispatch.prompt)}>
                    Approve
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                    Edit &amp; approve
                  </Button>
                  <Button variant="destructive" size="sm" onClick={() => onDeny?.()}>
                    Deny
                  </Button>
                  <span className="ml-auto text-xs text-muted-foreground">
                    runs in @{dispatch.toHandle}&apos;s sandbox
                  </span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The collapsed form. One monospace line saying what was decided, by whom, and
 * where the run went — plus a disclosure for the prompt, because the record
 * has to remain auditable even though it is no longer the thing you are doing.
 */
function ResolvedLine({
  dispatch,
  expired,
  prompt,
  toneText,
}: {
  dispatch: DispatchView;
  expired: boolean;
  prompt: string;
  /** Tailwind text class for the outcome tone. */
  toneText: string;
}) {
  const [showPrompt, setShowPrompt] = useState(false);

  const line = expired
    ? `Expired · no one responded · @${dispatch.fromHandle} may re-request`
    : dispatch.autoApproved
      ? `Auto-approved · dispatched to @${dispatch.toHandle} with no hold`
      : dispatch.status === "approved"
        ? `Approved by ${dispatch.decidedByName ?? "a member"} · dispatched to @${dispatch.toHandle}${
            dispatch.approvedPrompt ? " (edited)" : ""
          }`
        : `Denied by ${dispatch.decidedByName ?? "a member"} · @${dispatch.fromHandle} notified`;

  return (
    <div className="px-3.5 pb-2.5">
      <div className={cn("flex flex-wrap items-center gap-2 text-xs", toneText)}>
        <span>{line}</span>
        <Separator orientation="vertical" className="h-3" />
        <button
          type="button"
          onClick={() => setShowPrompt((v) => !v)}
          className="cursor-pointer rounded-sm text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {showPrompt ? "hide prompt" : "show prompt"}
        </button>
        {dispatch.runId && (
          <a
            href={`/agents/${dispatch.toHandle}`}
            className="text-primary underline-offset-2 hover:underline"
          >
            view run →
          </a>
        )}
        {dispatch.autoApproved && (
          <span className="ml-auto text-muted-foreground">override in channel settings</span>
        )}
      </div>
      {showPrompt && (
        <div className="mt-2 rounded-lg border bg-background px-3 py-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
          {prompt}
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/agent/confirm-dialog";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./agent-avatar";
import { clockTime } from "./format";
import { segmentBody } from "./mentions";
import { QueuedChip } from "./queued-chip";
import type { QueuedView, UserView } from "./types";

/** Who can be named in a body, for chips: agents by handle, people by username. */
export interface MentionTargets {
  /** Handles that resolve to a real agent — unknown ones stay plain text. */
  agentHandles: string[];
  /** Usernames of people who exist, lowercased. */
  usernames?: string[];
  /** The signed-in person's username, so a mention of you reads louder. */
  selfUsername?: string | null;
}

/**
 * A human's message: round avatar, name, time, prose with mention chips.
 *
 * This is the loudest row in the transcript and that is intentional — it is
 * the only kind a person authored, and everything below it is a consequence
 * of it. Agent output is quieter by design.
 *
 * The author can edit and delete it from a hover/focus menu; an admin can
 * delete anyone's. An edit changes what people read here and nothing else —
 * an agent that already had the message pasted into its terminal keeps the
 * original, and the "(edited)" tooltip says so.
 */
export function MessageHuman({
  author,
  createdAt,
  body,
  knownHandles,
  mentionTargets,
  queued,
  onCancelQueued,
  editedAt = null,
  deleted = false,
  canEdit = false,
  canDelete = false,
  onEdit,
  onDelete,
}: {
  author: UserView;
  createdAt: Date;
  body: string;
  /** Handles that resolve to a real agent — unknown ones stay plain text. */
  knownHandles: string[];
  /** People and agents for chips. Falls back to `knownHandles` alone. */
  mentionTargets?: MentionTargets;
  queued?: QueuedView;
  onCancelQueued?: () => void;
  editedAt?: Date | null;
  deleted?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  /** Resolves true when the edit was saved. */
  onEdit?: (body: string) => Promise<boolean>;
  onDelete?: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const showMenu = !deleted && !editing && ((canEdit && onEdit) || (canDelete && onDelete));

  return (
    <div className="group/msg relative flex gap-3 rounded-lg px-2 py-2.5 focus-within:bg-muted/40 hover:bg-muted/40">
      <UserAvatar name={author.name} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-bold">{author.name}</span>
          <time dateTime={createdAt.toISOString()} className="text-xs text-muted-foreground">
            {clockTime(createdAt)}
          </time>
          {editedAt && !deleted && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    tabIndex={0}
                    className="cursor-default rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  />
                }
              >
                {t("messageActions.edited")}
              </TooltipTrigger>
              <TooltipContent className="max-w-64">{t("messageActions.editedTip")}</TooltipContent>
            </Tooltip>
          )}
        </div>

        {deleted ? (
          <div className="mt-0.5 text-sm text-muted-foreground italic">
            {t("messageActions.deletedBody")}
          </div>
        ) : editing ? (
          <EditBox
            initial={body}
            busy={busy}
            onCancel={() => setEditing(false)}
            onSave={async (next) => {
              if (!onEdit) return;
              if (next.trim() === body.trim()) {
                setEditing(false);
                return;
              }
              setBusy(true);
              const ok = await onEdit(next.trim());
              setBusy(false);
              if (ok) setEditing(false);
            }}
          />
        ) : (
          <div className="mt-0.5 text-sm leading-relaxed text-foreground wrap-anywhere">
            <MentionText
              body={body}
              knownHandles={knownHandles}
              usernames={mentionTargets?.usernames}
              selfUsername={mentionTargets?.selfUsername}
            />
          </div>
        )}
        {queued && !deleted && <QueuedChip queued={queued} onCancel={onCancelQueued} />}
      </div>

      {showMenu && (
        <div
          // Revealed on hover or keyboard focus where there is a pointer to
          // hover with; always present on touch, where there is not.
          className="absolute top-1.5 right-1.5 opacity-100 group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 pointer-fine:opacity-0"
        >
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label={t("messageActions.menu")}
                  className="bg-background text-muted-foreground"
                />
              }
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              {canEdit && onEdit && (
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <HugeiconsIcon icon={PencilEdit02Icon} />
                  {t("messageActions.edit")}
                </DropdownMenuItem>
              )}
              {canDelete && onDelete && (
                <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                  <HugeiconsIcon icon={Delete02Icon} />
                  {t("messageActions.delete")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t("messageActions.deleteTitle")}
        description={t("messageActions.deleteBody")}
        confirmLabel={t("messageActions.deleteConfirm")}
        cancelLabel={t("common.cancel")}
        busy={busy}
        onConfirm={async () => {
          if (!onDelete) return;
          setBusy(true);
          const ok = await onDelete();
          setBusy(false);
          if (ok) setConfirmDelete(false);
        }}
      />
    </div>
  );
}

/** Inline editor: Esc cancels, Ctrl/⌘+Enter saves. */
function EditBox({
  initial,
  busy,
  onCancel,
  onSave,
}: {
  initial: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (body: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }, []);

  return (
    <div className="mt-1.5 flex flex-col gap-2">
      <Textarea
        ref={ref}
        value={value}
        disabled={busy}
        aria-label={t("messageActions.editLabel")}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            if (value.trim()) onSave(value);
          }
        }}
        className="max-h-60 min-h-16"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !value.trim()} onClick={() => onSave(value)}>
          {t("common.save")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <span className="text-xs text-muted-foreground">{t("messageActions.editHint")}</span>
      </div>
    </div>
  );
}

/**
 * Message body with `@handle` rendered as a chip.
 *
 * A chip for an agent is a promise that a run was created, so only *resolved*
 * handles get one; `@ghost` renders as the text the author typed. Anything
 * else would imply an agent is working when nothing was dispatched. People get
 * a chip of their own, quieter — naming a person notifies them and starts
 * nothing — except a mention of you, which is the one you are looking for.
 */
export function MentionText({
  body,
  knownHandles,
  usernames = [],
  selfUsername = null,
}: {
  body: string;
  knownHandles: string[];
  usernames?: string[];
  selfUsername?: string | null;
}) {
  const people = new Set(usernames.map((u) => u.toLowerCase()));
  const self = selfUsername?.toLowerCase() ?? null;
  return (
    <>
      {segmentBody(body, knownHandles).map((segment, i) => {
        if (segment.type === "mention" && segment.known) {
          return (
            <span key={i} className="rounded-sm bg-primary/10 px-1 py-px font-medium text-primary">
              {segment.text}
            </span>
          );
        }
        if (segment.type === "mention") {
          const handle = segment.handle.toLowerCase();
          if (handle === self) {
            return (
              <span
                key={i}
                data-mention="self"
                className={cn("rounded-sm px-1 py-px font-semibold", toneClasses.warning.soft)}
              >
                {segment.text}
              </span>
            );
          }
          if (people.has(handle)) {
            return (
              <span
                key={i}
                data-mention="person"
                className="rounded-sm bg-muted px-1 py-px font-medium text-foreground"
              >
                {segment.text}
              </span>
            );
          }
        }
        return <span key={i}>{segment.text}</span>;
      })}
    </>
  );
}

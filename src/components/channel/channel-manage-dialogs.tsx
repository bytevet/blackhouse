import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/agent/confirm-dialog";
import { archiveChannel, deleteChannel, updateChannel } from "./channel-api";
import type { ChannelRow } from "./channel-mapping";
import { PROTECTED_CHANNEL, type ChannelManageAction } from "./channel-header";
import type { ChannelView } from "./types";

/**
 * The dialogs behind the channel header's management items.
 *
 * One component owns all four so the page holds a single `action` state and
 * every write reports back the same way: `onUpdated` with the row the server
 * returned, or `onDeleted`. The server is the authority on who may do this —
 * the header only offers the items when `viewer.canManage` — so a 403 or 409
 * here is shown inline rather than assumed away.
 */
export function ChannelManageDialogs({
  channel,
  action,
  onClose,
  onUpdated,
  onDeleted,
}: {
  channel: ChannelView;
  action: ChannelManageAction | null;
  onClose: () => void;
  onUpdated: (row: ChannelRow & { isArchived?: boolean }) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A failure from the last dialog must not greet the next one.
  useEffect(() => {
    setError(null);
  }, [action]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const errorStrip = error ? (
    <Alert variant="destructive">
      <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
      <AlertDescription className="wrap-anywhere">{error}</AlertDescription>
    </Alert>
  ) : null;

  return (
    <>
      <EditChannelDialog
        open={action === "edit"}
        channel={channel}
        busy={busy}
        error={errorStrip}
        onClose={onClose}
        onSave={(input) =>
          void run(async () => {
            const updated = await updateChannel(channel.id, input);
            onUpdated(updated);
            onClose();
          })
        }
      />

      <ConfirmDialog
        open={action === "archive"}
        onClose={onClose}
        onConfirm={() =>
          void run(async () => {
            const updated = await archiveChannel(channel.id, true);
            onUpdated({ ...updated, isArchived: true });
            onClose();
          })
        }
        busy={busy}
        title={t("channelManage.archiveTitle", { slug: channel.slug })}
        description={t("channelManage.archiveBody")}
        consequence={error ?? t("channelManage.archiveConsequence")}
        tone="warning"
        confirmLabel={t("channelManage.archiveConfirm")}
        cancelLabel={t("common.cancel")}
      />

      <ConfirmDialog
        open={action === "unarchive"}
        onClose={onClose}
        onConfirm={() =>
          void run(async () => {
            const updated = await archiveChannel(channel.id, false);
            onUpdated({ ...updated, isArchived: false });
            onClose();
          })
        }
        busy={busy}
        title={t("channelManage.unarchiveTitle", { slug: channel.slug })}
        description={t("channelManage.unarchiveBody")}
        consequence={error ?? undefined}
        tone="info"
        confirmLabel={t("channelManage.unarchiveConfirm")}
        cancelLabel={t("common.cancel")}
      />

      <ConfirmDialog
        open={action === "delete"}
        onClose={onClose}
        onConfirm={() =>
          void run(async () => {
            await deleteChannel(channel.id);
            onClose();
            onDeleted();
          })
        }
        busy={busy}
        title={t("channelManage.deleteTitle", { slug: channel.slug })}
        description={t("channelManage.deleteBody")}
        consequence={error ?? t("channelManage.deleteConsequence")}
        confirmLabel={t("channelManage.deleteConfirm")}
        cancelLabel={t("common.cancel")}
      />
    </>
  );
}

/** Slug and topic. `#general` keeps its slug: `/channels` redirects to it. */
function EditChannelDialog({
  open,
  channel,
  busy,
  error,
  onClose,
  onSave,
}: {
  open: boolean;
  channel: ChannelView;
  busy: boolean;
  error: React.ReactNode;
  onClose: () => void;
  onSave: (input: { slug?: string; topic: string | null }) => void;
}) {
  const { t } = useTranslation();
  const [slug, setSlug] = useState(channel.slug);
  const [topic, setTopic] = useState(channel.topic ?? "");

  // Re-seed on every opening, so a cancelled edit does not linger.
  useEffect(() => {
    if (open) {
      setSlug(channel.slug);
      setTopic(channel.topic ?? "");
    }
  }, [open, channel.slug, channel.topic]);

  const permanent = channel.slug === PROTECTED_CHANNEL;
  const normalised = slug
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  const valid = /^[a-z0-9][a-z0-9-]*$/.test(normalised) && normalised.length <= 64;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("channelManage.editTitle")}</DialogTitle>
          <DialogDescription>{t("channelManage.editDescription")}</DialogDescription>
        </DialogHeader>
        <form
          id="edit-channel-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            onSave({
              ...(normalised !== channel.slug && { slug: normalised }),
              topic: topic.trim() || null,
            });
          }}
        >
          <FieldGroup>
            <Field data-disabled={permanent || undefined}>
              <FieldLabel htmlFor="edit-channel-slug">{t("channelManage.nameLabel")}</FieldLabel>
              <InputGroup>
                <InputGroupAddon>#</InputGroupAddon>
                <InputGroupInput
                  id="edit-channel-slug"
                  value={slug}
                  disabled={permanent}
                  onChange={(e) => setSlug(e.target.value)}
                  aria-invalid={!valid || undefined}
                />
              </InputGroup>
              <FieldDescription>
                {permanent ? t("channelManage.generalPermanent") : t("channelManage.nameHelp")}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="edit-channel-topic">{t("channelManage.topicLabel")}</FieldLabel>
              <Textarea
                id="edit-channel-topic"
                value={topic}
                maxLength={500}
                rows={3}
                placeholder={t("channelManage.topicPlaceholder")}
                onChange={(e) => setTopic(e.target.value)}
              />
            </Field>
            {error}
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="edit-channel-form" disabled={busy || !valid}>
            {busy && <Spinner />}
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

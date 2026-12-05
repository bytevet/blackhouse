import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  Copy01Icon,
  Delete02Icon,
  PlusSignIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { SettingsHeader } from "@/layouts/settings-layout";
import { useResource } from "@/hooks/use-resource";
import { requestJson } from "@/lib/request";
import { timeAgo } from "@/lib/time";
import { toneClasses, type StatusTone } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

type InviteRole = "user" | "admin";
type InviteState = "valid" | "used" | "expired";

interface InviteRow {
  id: string;
  role: InviteRole;
  note: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  usedByName: string | null;
  state: InviteState;
}

interface CreatedInvite {
  id: string;
  role: InviteRole;
  expiresAt: string;
  url: string;
}

const STATE_TONE: Record<InviteState, StatusTone> = {
  valid: "success",
  used: "neutral",
  expired: "warning",
};

const EXPIRY_DAYS = ["1", "3", "7", "30"] as const;

/**
 * Invite links — the only way a new person gets an account.
 *
 * The server stores a hash, never the token, so the URL exists in exactly one
 * response: the create call. This page shows it once, with a copy button and a
 * plain warning, and the list afterwards can only say what state a link is in.
 */
export function InvitesPage() {
  const { t } = useTranslation();
  const invites = useResource<InviteRow[]>(
    (signal) => requestJson<InviteRow[]>("/api/settings/invites", { signal }),
    [],
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [role, setRole] = useState<InviteRole>("user");
  const [days, setDays] = useState<(typeof EXPIRY_DAYS)[number]>("3");
  const [note, setNote] = useState("");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<InviteRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  function openCreate() {
    setRole("user");
    setDays("3");
    setNote("");
    setCreated(null);
    setCopied(false);
    setActionError(null);
    setCreateOpen(true);
  }

  async function create() {
    setBusy(true);
    setActionError(null);
    try {
      const result = await requestJson<CreatedInvite>("/api/settings/invites", {
        method: "POST",
        body: { role, expiresInHours: Number(days) * 24, note: note.trim() || null },
      });
      setCreated(result);
      invites.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // No clipboard permission (or plain HTTP): the field is selectable, so
      // the fallback is the person's own copy.
      setCopied(false);
    }
  }

  async function revoke(row: InviteRow) {
    setBusy(true);
    setActionError(null);
    try {
      await requestJson(`/api/settings/invites/${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      setRevoking(null);
      invites.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const roleItems = [
    { value: "user", label: t("members.roles.user") },
    { value: "admin", label: t("members.roles.admin") },
  ];
  const dayItems = EXPIRY_DAYS.map((value) => ({
    value,
    label: t("invites.days", { count: Number(value) }),
  }));
  const rows = invites.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <SettingsHeader
        title={t("invites.title")}
        description={t("invites.description")}
        action={
          <Button size="sm" onClick={openCreate}>
            <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
            {t("invites.create")}
          </Button>
        }
      />

      {(invites.error || (actionError && !createOpen)) && (
        <Alert variant="destructive">
          <AlertTitle>{t("invites.failed")}</AlertTitle>
          <AlertDescription>{actionError ?? invites.error}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="xs" onClick={() => setActionError(null)}>
              {t("common.close")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {invites.loading && !invites.data ? (
        <div className="grid place-items-center p-10" aria-busy="true">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : rows.length === 0 ? (
        <Card className="items-center px-6 py-10 text-center text-sm text-muted-foreground">
          {t("invites.empty")}
        </Card>
      ) : (
        <Card className="gap-0 py-0">
          {rows.map((row) => (
            <div
              key={row.id}
              data-testid={`invite-row-${row.id}`}
              className="flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0 flex-[1_1_220px]">
                <div className="truncate text-sm font-semibold">
                  {row.note || t("invites.noNote")}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {row.state === "used"
                    ? t("invites.usedBy", {
                        name: row.usedByName ?? "—",
                        when: row.usedAt ? timeAgo(row.usedAt) : "",
                      })
                    : row.state === "expired"
                      ? t("invites.expiredAgo", { when: timeAgo(row.expiresAt) })
                      : t("invites.expiresAt", {
                          when: new Date(row.expiresAt).toLocaleString(),
                        })}
                </div>
              </div>
              <Badge variant="outline">
                {row.role === "admin" ? t("members.roles.admin") : t("members.roles.user")}
              </Badge>
              <Badge variant="outline" className={toneClasses[STATE_TONE[row.state]].soft}>
                {t(`invites.state.${row.state}`)}
              </Badge>
              {row.state === "valid" ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("invites.revoke")}
                  title={t("invites.revoke")}
                  onClick={() => setRevoking(row)}
                >
                  <HugeiconsIcon icon={Delete02Icon} className="size-4" />
                </Button>
              ) : (
                // Keeps the column aligned with the rows that have the button.
                <span aria-hidden className="size-8" />
              )}
            </div>
          ))}
        </Card>
      )}

      <Dialog open={createOpen} onOpenChange={(open) => !open && setCreateOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{created ? t("invites.createdTitle") : t("invites.create")}</DialogTitle>
            <DialogDescription>
              {created ? t("invites.createdDescription") : t("invites.createDescription")}
            </DialogDescription>
          </DialogHeader>

          {actionError && (
            <Alert variant="destructive">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          )}

          {created ? (
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="invite-url">{t("invites.link")}</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="invite-url"
                    readOnly
                    value={created.url}
                    onFocus={(e) => e.currentTarget.select()}
                    className="font-mono text-xs"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={t("invites.copy")}
                      onClick={() => void copy(created.url)}
                    >
                      <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  {copied
                    ? t("invites.copied")
                    : t("invites.expiresAt", {
                        when: new Date(created.expiresAt).toLocaleString(),
                      })}
                </FieldDescription>
              </Field>
              <Alert className={cn(toneClasses.warning.soft)}>
                <HugeiconsIcon icon={Alert02Icon} />
                <AlertDescription className="text-current">
                  {t("invites.shownOnce")}
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <FieldGroup className="gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>{t("invites.role")}</FieldLabel>
                  <Select
                    items={roleItems}
                    value={role}
                    onValueChange={(next) => next && setRole(next as InviteRole)}
                  >
                    <SelectTrigger className="w-full" aria-label={t("invites.role")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {roleItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>{t("invites.expiry")}</FieldLabel>
                  <Select
                    items={dayItems}
                    value={days}
                    onValueChange={(next) => next && setDays(next as (typeof EXPIRY_DAYS)[number])}
                  >
                    <SelectTrigger className="w-full" aria-label={t("invites.expiry")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {dayItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              {role === "admin" && (
                <p className={cn("text-xs", toneClasses.warning.text)}>
                  {t("invites.adminWarning")}
                </p>
              )}
              <Field>
                <FieldLabel htmlFor="invite-note">{t("invites.note")}</FieldLabel>
                <Input
                  id="invite-note"
                  maxLength={200}
                  value={note}
                  placeholder={t("invites.notePlaceholder")}
                  onChange={(e) => setNote(e.target.value)}
                />
                <FieldDescription>{t("invites.noteHelp")}</FieldDescription>
              </Field>
            </FieldGroup>
          )}

          <DialogFooter>
            {created ? (
              <Button onClick={() => setCreateOpen(false)}>{t("invites.done")}</Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button disabled={busy} onClick={() => void create()}>
                  {busy && <Spinner />}
                  {t("invites.createLink")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("invites.revokeTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("invites.revokeBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => revoking && void revoke(revoking)}
            >
              {busy && <Spinner />}
              {t("invites.revoke")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

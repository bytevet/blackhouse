import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Delete02Icon, MailAdd01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { client, unwrap, type Paginated } from "@/lib/api";
import { useResource } from "@/hooks/use-resource";
import { useSession } from "@/lib/auth-client";
import { Link } from "react-router";
import { SettingsHeader } from "@/layouts/settings-layout";
import { agentStatusConfig, toneClasses } from "@/lib/agent-status";
import type { AgentStatus } from "@/db/schema";
import type { TranslationKey } from "@/i18n";

interface UserRow {
  id: string;
  name: string;
  email: string;
  username: string | null;
  role: string | null;
  banned: boolean | null;
}

interface AgentRow {
  id: string;
  handle: string;
  displayName: string;
  blueprintId: string;
  status: AgentStatus;
}

interface InviteDraft {
  name: string;
  email: string;
  username: string;
  password: string;
  role: "admin" | "user";
}

const EMPTY_INVITE: InviteDraft = {
  name: "",
  email: "",
  username: "",
  password: "",
  role: "user",
};

function initials(text: string): string {
  const parts = text
    .replace(/^@/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : text.replace(/^@/, "").slice(0, 2);
  return letters.toUpperCase();
}

/**
 * People and agents in this workspace, in one list.
 *
 * They share a screen because they share a channel — an agent is a member you
 * can @mention — but they are badged apart, because only humans can approve an
 * agent→agent dispatch and that distinction is a safety property, not a
 * cosmetic one. Agents carry no role for the same reason.
 *
 * The design calls this "Invite people" with an email invite flow. Better Auth
 * has no invite table here, so this creates the account directly with a
 * starting password — the same thing the old team screen did.
 */
export function MembersPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";
  const selfId = session?.user?.id;

  const [draft, setDraft] = useState<InviteDraft | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<UserRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const users = useResource<Paginated<UserRow>>(
    async () => unwrap<Paginated<UserRow>>(await client.api.settings.users.$get({ query: {} })),
    [],
  );
  const agents = useResource<AgentRow[]>(
    async () => unwrap<AgentRow[]>(await client.api.agents.$get()),
    [],
  );

  async function invite() {
    if (!draft) return;
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(
        await client.api.settings.users.$post({
          json: {
            name: draft.name.trim(),
            email: draft.email.trim(),
            username: draft.username.trim() || undefined,
            password: draft.password,
            role: draft.role,
          },
        }),
      );
      setDraft(null);
      users.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: UserRow) {
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(await client.api.settings.users[":id"].$delete({ param: { id: row.id } }));
      setConfirmRemove(null);
      users.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(row: UserRow, role: "user" | "admin") {
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(
        await client.api.settings.users[":id"].role.$put({
          param: { id: row.id },
          json: { role },
        }),
      );
      users.reload();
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
  const rowClass =
    "flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-b-0";

  return (
    <div className="flex flex-col gap-5">
      <SettingsHeader
        title={t("members.title")}
        description={t("members.description")}
        action={
          isAdmin ? (
            <div className="flex flex-wrap gap-2">
              {/* The invite link is the normal way in; a direct account is the
                  fallback for someone who cannot open one. */}
              <Button size="sm" nativeButton={false} render={<Link to="/settings/invites" />}>
                <HugeiconsIcon icon={MailAdd01Icon} className="size-4" />
                {t("members.invitePeople")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDraft(EMPTY_INVITE)}>
                <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
                {t("members.add")}
              </Button>
            </div>
          ) : undefined
        }
      />

      {(users.error || actionError) && (
        <Alert variant="destructive">
          <AlertTitle>{t("members.failed")}</AlertTitle>
          <AlertDescription>{actionError ?? users.error}</AlertDescription>
          <AlertAction>
            <Button
              variant="ghost"
              size="xs"
              aria-label={t("common.close")}
              onClick={() => setActionError(null)}
            >
              {t("common.close")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {users.loading && !users.data ? (
        <div className="grid place-items-center p-10" aria-busy="true">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : (
        <Card className="gap-0 py-0">
          {(users.data?.data ?? []).map((user) => (
            <div key={user.id} data-testid={`member-row-${user.id}`} className={rowClass}>
              <span className="grid size-8 flex-none place-items-center rounded-full bg-muted text-xs font-bold text-foreground">
                {initials(user.name || user.email)}
              </span>
              <div className="min-w-0 flex-[1_1_180px]">
                <div className="truncate text-sm font-semibold">{user.name || user.email}</div>
                <div className="truncate text-xs text-muted-foreground">{user.email}</div>
              </div>
              <Badge variant="outline">{t("members.human")}</Badge>
              {isAdmin && user.id !== selfId ? (
                <>
                  <Select
                    items={roleItems}
                    value={(user.role ?? "user") as "admin" | "user"}
                    onValueChange={(role) => {
                      if (role) void changeRole(user, role);
                    }}
                  >
                    <SelectTrigger size="sm" className="w-30" aria-label={t("members.role")}>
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
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("members.remove")}
                    onClick={() => setConfirmRemove(user)}
                  >
                    <HugeiconsIcon icon={Delete02Icon} className="size-4" />
                  </Button>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {user.role ?? "user"}
                  {user.id === selfId ? ` · ${t("members.you")}` : ""}
                </span>
              )}
            </div>
          ))}

          {(agents.data ?? []).map((agent) => {
            const statusEntry = agentStatusConfig[agent.status];
            return (
              <div key={agent.id} className={rowClass}>
                <span className="grid size-8 flex-none place-items-center rounded-lg border border-primary/30 bg-muted text-xs font-bold text-primary">
                  {initials(agent.handle)}
                </span>
                <div className="min-w-0 flex-[1_1_180px]">
                  <div className="truncate text-sm font-semibold">@{agent.handle}</div>
                  <div className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "inline-block size-1.5 shrink-0 rounded-full",
                        toneClasses[statusEntry.tone].dot,
                      )}
                    />
                    {agent.displayName} · {t(statusEntry.labelKey as TranslationKey)}
                  </div>
                </div>
                <Badge variant="secondary">{t("members.agent")}</Badge>
                {/* Agents hold no role: approving a dispatch is a human act, and
                    giving one a role here would suggest otherwise. */}
                <span className="text-xs text-muted-foreground">—</span>
              </div>
            );
          })}
        </Card>
      )}

      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("members.add")}</DialogTitle>
            <DialogDescription>{t("members.addDescription")}</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="member-name">{t("members.name")}</FieldLabel>
                  <Input
                    id="member-name"
                    required
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="member-username">{t("members.username")}</FieldLabel>
                  <Input
                    id="member-username"
                    value={draft.username}
                    onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="member-email">{t("members.email")}</FieldLabel>
                <Input
                  id="member-email"
                  type="email"
                  required
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="member-password">{t("members.password")}</FieldLabel>
                <Input
                  id="member-password"
                  type="password"
                  required
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                />
                <FieldDescription>{t("members.passwordHelp")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>{t("members.role")}</FieldLabel>
                <Select
                  items={roleItems}
                  value={draft.role}
                  onValueChange={(role) => {
                    if (role) setDraft({ ...draft, role: role as InviteDraft["role"] });
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={t("members.role")}>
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
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy} onClick={() => void invite()}>
              {busy && <Spinner />}
              {t("members.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => !open && setConfirmRemove(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("members.removeTitle")}</AlertDialogTitle>
            {confirmRemove && (
              <AlertDialogDescription>
                {t("members.removeBody", { name: confirmRemove.name || confirmRemove.email })}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => confirmRemove && void remove(confirmRemove)}
            >
              {busy && <Spinner />}
              {t("members.remove")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

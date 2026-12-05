import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert02Icon, Key01Icon, Login01Icon } from "@hugeicons/core-free-icons";
import { AGENT_PRESETS, type CredentialCli } from "@server/agents/cli-presets";
import { SettingsHeader } from "@/layouts/settings-layout";
import { useResource } from "@/hooks/use-resource";
import { requestJson } from "@/lib/request";
import { timeAgo } from "@/lib/time";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/agent/confirm-dialog";

interface CredentialSummary {
  cli: CredentialCli;
  isSet: boolean;
  last4: string | null;
  updatedAt: string | null;
}

/**
 * Provider credentials, per CLI. Admin-only and write-only.
 *
 * The server never returns a key — only whether one is set, its last four
 * characters and when it changed — so nothing here can display a value, and
 * the input is cleared the moment a save succeeds.
 *
 * The page states the uncomfortable part out loud: a key reaches an agent as
 * an environment variable, and anyone who can talk to that agent can ask it to
 * print it. That is a property of giving a model a shell, not a bug to fix.
 */
export function CredentialsPage() {
  const { t } = useTranslation();
  const creds = useResource<{ credentials: CredentialSummary[] }>(
    (signal) => requestJson("/api/settings/credentials", { signal }),
    [],
  );

  return (
    <div className="flex flex-col gap-5">
      <SettingsHeader title={t("credentials.title")} description={t("credentials.description")} />

      <Alert className={toneClasses.warning.soft}>
        <HugeiconsIcon icon={Alert02Icon} />
        <AlertTitle>{t("credentials.warningTitle")}</AlertTitle>
        <AlertDescription className="text-current">{t("credentials.warningBody")}</AlertDescription>
      </Alert>

      <div className="grid gap-3 md:grid-cols-2">
        <ModeCard
          icon={Key01Icon}
          title={t("credentials.modeKeyTitle")}
          body={t("credentials.modeKeyBody")}
        />
        <ModeCard
          icon={Login01Icon}
          title={t("credentials.modeLoginTitle")}
          body={t("credentials.modeLoginBody")}
        />
      </div>

      {creds.error && (
        <Alert variant="destructive">
          <AlertTitle>{t("credentials.failed")}</AlertTitle>
          <AlertDescription>{creds.error}</AlertDescription>
        </Alert>
      )}

      {creds.loading && !creds.data ? (
        <div className="grid place-items-center p-10" aria-busy="true">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {(creds.data?.credentials ?? []).map((row) => (
            <CredentialCard
              key={row.cli}
              row={row}
              onChange={(next) =>
                creds.set({
                  credentials: (creds.data?.credentials ?? []).map((c) =>
                    c.cli === next.cli ? next : c,
                  ),
                })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ModeCard({ icon, title, body }: { icon: typeof Key01Icon; title: string; body: string }) {
  return (
    <div className="flex gap-3 rounded-2xl border p-4">
      <span className="grid size-8 flex-none place-items-center rounded-lg bg-muted">
        <HugeiconsIcon icon={icon} className="size-4" />
      </span>
      <div className="min-w-0">
        <div className="text-sm font-semibold">{title}</div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}

function CredentialCard({
  row,
  onChange,
}: {
  row: CredentialSummary;
  onChange: (next: CredentialSummary) => void;
}) {
  const { t } = useTranslation();
  const preset = AGENT_PRESETS[row.cli];
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputId = `credential-${row.cli}`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (value.trim().length < 8) {
      setError(t("credentials.tooShort"));
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await requestJson<{ credential: CredentialSummary }>(
        `/api/settings/credentials/${row.cli}`,
        { method: "PUT", body: { apiKey: value.trim() } },
      );
      // Write-only: the value leaves this component the moment it is stored.
      setValue("");
      setSaved(true);
      onChange(res.credential);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await requestJson<{ credential: CredentialSummary }>(
        `/api/settings/credentials/${row.cli}`,
        { method: "DELETE" },
      );
      setConfirmRemove(false);
      onChange(res.credential);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid={`credential-${row.cli}`}>
      <CardHeader>
        <CardTitle>{preset.displayName}</CardTitle>
        <CardDescription>
          {row.isSet
            ? t("credentials.setDetail", {
                last4: row.last4 ?? "????",
                when: row.updatedAt ? timeAgo(row.updatedAt) : "",
              })
            : t("credentials.notSetDetail")}
        </CardDescription>
        <CardAction>
          <Badge
            variant="outline"
            className={row.isSet ? toneClasses.success.soft : toneClasses.neutral.soft}
          >
            {row.isSet ? t("credentials.set") : t("credentials.notSet")}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-col gap-3">
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor={inputId}>
              {row.isSet ? t("credentials.replaceLabel") : t("credentials.setLabel")}
            </FieldLabel>
            <div className="flex flex-wrap gap-2">
              <Input
                id={inputId}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={value}
                placeholder={
                  row.isSet ? `•••• ${row.last4 ?? ""}` : t("credentials.keyPlaceholder")
                }
                onChange={(e) => {
                  setValue(e.target.value);
                  setSaved(false);
                }}
                aria-invalid={!!error || undefined}
                className="min-w-0 flex-[1_1_240px] font-mono"
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={busy || !value.trim()}>
                  {busy && <Spinner />}
                  {row.isSet ? t("credentials.replace") : t("credentials.save")}
                </Button>
                {row.isSet && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmRemove(true)}
                  >
                    {t("credentials.remove")}
                  </Button>
                )}
              </div>
            </div>
            <FieldDescription className={cn(error && "text-destructive")}>
              {error ??
                (saved
                  ? t("credentials.savedRestart")
                  : t("credentials.envHelp", { env: preset.credentialEnv ?? "—" }))}
            </FieldDescription>
          </Field>
        </form>
      </CardContent>

      <ConfirmDialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => void remove()}
        busy={busy}
        title={t("credentials.removeTitle", { cli: preset.displayName })}
        description={t("credentials.removeBody")}
        consequence={t("credentials.removeConsequence")}
        tone="warning"
        confirmLabel={t("credentials.remove")}
        cancelLabel={t("common.cancel")}
      />
    </Card>
  );
}

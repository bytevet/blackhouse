import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Logout01Icon } from "@hugeicons/core-free-icons";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { client, unwrap } from "@/lib/api";
import { signOut, useSession } from "@/lib/auth-client";
import { toneClasses } from "@/lib/agent-status";

/**
 * The signed-in user's own account: display name, password, sign out.
 *
 * Kept separate from Members because the operations are different — this
 * screen calls `PUT /api/settings/profile`, which any member may use on
 * themselves, while Members is admin-only and acts on other people.
 */
export function ProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: session } = useSession();

  const [name, setName] = useState(session?.user?.name ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  // There is no toast in the kit; the confirmation is an inline notice that
  // clears itself, the way the old toast timed out.
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function save(body: Record<string, string>) {
    setBusy(true);
    setError(null);
    try {
      await unwrap(await client.api.settings.profile.$put({ json: body }));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveName() {
    setErrors({});
    if (!name.trim()) {
      setErrors({ name: t("profile.nameRequired") });
      return;
    }
    await save({ name: name.trim() });
  }

  async function savePassword() {
    const next: Record<string, string> = {};
    if (!currentPassword) next.currentPassword = t("profile.currentRequired");
    if (newPassword.length < 8) next.newPassword = t("profile.passwordTooShort");
    if (newPassword !== confirmPassword) next.confirmPassword = t("profile.passwordMismatch");
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    await save({ currentPassword, newPassword });
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold">{t("profile.title")}</h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">
          {t("profile.description")}
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>{t("profile.failed")}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="xs" onClick={() => setError(null)}>
              {t("common.close")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {saved && (
        <Alert role="status" className={toneClasses.success.soft}>
          <AlertTitle>{t("profile.updated")}</AlertTitle>
          <AlertAction>
            <Button variant="ghost" size="xs" onClick={() => setSaved(false)}>
              {t("common.close")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("profile.identity")}</CardTitle>
          {session?.user?.email && <CardDescription>{session.user.email}</CardDescription>}
        </CardHeader>
        <CardContent>
          <Field data-invalid={!!errors.name || undefined}>
            <FieldLabel htmlFor="profile-name">{t("profile.displayName")}</FieldLabel>
            <Input
              id="profile-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("profile.namePlaceholder")}
              aria-invalid={!!errors.name || undefined}
            />
            <FieldDescription>{t("profile.displayNameHelp")}</FieldDescription>
            <FieldError>{errors.name}</FieldError>
          </Field>
        </CardContent>
        <CardFooter>
          <Button size="sm" disabled={busy} onClick={() => void saveName()}>
            {busy && <Spinner />}
            {t("common.save")}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("profile.changePassword")}</CardTitle>
          <CardDescription>{t("profile.changePasswordHelp")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field data-invalid={!!errors.currentPassword || undefined}>
            <FieldLabel htmlFor="profile-current-password">
              {t("profile.currentPassword")}
            </FieldLabel>
            <Input
              id="profile-current-password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              aria-invalid={!!errors.currentPassword || undefined}
            />
            <FieldError>{errors.currentPassword}</FieldError>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field data-invalid={!!errors.newPassword || undefined}>
              <FieldLabel htmlFor="profile-new-password">{t("profile.newPassword")}</FieldLabel>
              <Input
                id="profile-new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                aria-invalid={!!errors.newPassword || undefined}
              />
              <FieldError>{errors.newPassword}</FieldError>
            </Field>
            <Field data-invalid={!!errors.confirmPassword || undefined}>
              <FieldLabel htmlFor="profile-confirm-password">
                {t("profile.confirmPassword")}
              </FieldLabel>
              <Input
                id="profile-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                aria-invalid={!!errors.confirmPassword || undefined}
              />
              <FieldError>{errors.confirmPassword}</FieldError>
            </Field>
          </div>
        </CardContent>
        <CardFooter>
          <Button size="sm" disabled={busy} onClick={() => void savePassword()}>
            {busy && <Spinner />}
            {t("profile.updatePassword")}
          </Button>
        </CardFooter>
      </Card>

      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void signOut().then(() => navigate("/login", { replace: true }));
          }}
        >
          <HugeiconsIcon icon={Logout01Icon} className="size-4" />
          {t("nav.signOut")}
        </Button>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  Cancel01Icon,
  GithubIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons";
import { z } from "zod";
import { signIn } from "@/lib/auth-client";
import { requestJson } from "@/lib/request";
import { Logo } from "@/components/logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";

type InviteState = "valid" | "used" | "expired" | "unknown";

/**
 * Accept an invite link: `/invite/:token`, outside the auth guard.
 *
 * Accounts are invite-only, so this is the only way in for someone new. The
 * token is the credential — there is no session yet — and the server consumes
 * it atomically on accept, so a link that was already used, expired or revoked
 * says so plainly instead of showing a form that cannot work.
 *
 * On success the server sets the session cookie on the response. A full page
 * load into the app (rather than a client-side navigate) is deliberate: it is
 * the one way to be certain the auth client reads the new session instead of
 * the "signed out" it cached when this page loaded.
 */
export function InvitePage() {
  const { token = "" } = useParams();
  const { t } = useTranslation();

  const [state, setState] = useState<InviteState | null>(null);
  const [role, setRole] = useState<"user" | "admin" | null>(null);
  const [githubOAuth, setGithubOAuth] = useState(false);
  const [form, setForm] = useState({ name: "", username: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPw, setShowPw] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    requestJson<{ state: InviteState; role: "user" | "admin" | null }>(
      `/api/invites/${encodeURIComponent(token)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        setState(res.state);
        setRole(res.role);
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("unknown");
      });
    fetch("/api/config")
      .then((r) => r.json())
      .then((c: { githubOAuth?: boolean }) => setGithubOAuth(Boolean(c.githubOAuth)))
      .catch(() => {});
    return () => controller.abort();
  }, [token]);

  const schema = z.object({
    name: z.string().trim().min(1, t("invite.nameRequired")),
    username: z
      .string()
      .trim()
      // Narrower than the accept route's own check: Better Auth's username
      // plugin also refuses "-", so a hyphen passes one and fails the other.
      .regex(/^[a-z0-9][a-z0-9_]{1,31}$/, t("invite.usernameInvalid")),
    password: z.string().min(8, t("invite.passwordTooShort")),
  });

  async function accept(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const parsed = schema.safeParse({ ...form, username: form.username.toLowerCase() });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] = issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await requestJson(`/api/invites/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        body: parsed.data,
      });
      window.location.assign("/channels");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("auth.unexpectedError"));
      setSubmitting(false);
    }
  }

  async function acceptWithGitHub() {
    setError("");
    try {
      // Parks the token in a short-lived cookie the account-create hook claims
      // when GitHub sends the browser back.
      await requestJson(`/api/invites/${encodeURIComponent(token)}/github`, {
        method: "POST",
        body: {},
      });
      await signIn.social({ provider: "github", callbackURL: "/channels" });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("auth.unexpectedError"));
    }
  }

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      <div className="fixed top-4 right-4 z-50 flex gap-1.5">
        <LanguageSwitcher />
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 py-10">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <Logo />

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold">{t("invite.title")}</h1>
                {state === "valid" && role && (
                  <Badge variant={role === "admin" ? "default" : "secondary"}>
                    {role === "admin" ? t("invite.roleAdmin") : t("invite.roleUser")}
                  </Badge>
                )}
              </div>
              {(state === null || state === "valid") && (
                <CardDescription>
                  {state === "valid" ? t("invite.subtitle") : t("invite.subtitleChecking")}
                </CardDescription>
              )}
            </CardHeader>

            <CardContent className="flex flex-col gap-5">
              {state === null && (
                <div className="grid place-items-center py-6" aria-busy="true">
                  <Spinner aria-label={t("common.loading")} />
                </div>
              )}

              {state !== null && state !== "valid" && (
                <Alert variant="destructive" data-testid="invite-state">
                  <HugeiconsIcon icon={Alert02Icon} />
                  <AlertTitle>{t(`invite.state.${state}.title`)}</AlertTitle>
                  <AlertDescription>{t(`invite.state.${state}.body`)}</AlertDescription>
                </Alert>
              )}

              {state === "valid" && (
                <>
                  {error && (
                    <Alert variant="destructive">
                      <AlertDescription className="wrap-anywhere">{error}</AlertDescription>
                      <AlertAction>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("common.close")}
                          onClick={() => setError("")}
                        >
                          <HugeiconsIcon icon={Cancel01Icon} />
                        </Button>
                      </AlertAction>
                    </Alert>
                  )}

                  <form onSubmit={accept} noValidate>
                    <FieldGroup className="gap-4">
                      <Field data-invalid={!!errors.name || undefined}>
                        <FieldLabel htmlFor="invite-name">{t("invite.name")}</FieldLabel>
                        <Input
                          id="invite-name"
                          value={form.name}
                          autoComplete="name"
                          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                          aria-invalid={!!errors.name || undefined}
                        />
                        {errors.name && <FieldError>{errors.name}</FieldError>}
                      </Field>

                      <Field data-invalid={!!errors.username || undefined}>
                        <FieldLabel htmlFor="invite-username">{t("invite.username")}</FieldLabel>
                        <Input
                          id="invite-username"
                          value={form.username}
                          autoComplete="username"
                          autoCapitalize="none"
                          onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                          aria-invalid={!!errors.username || undefined}
                        />
                        {errors.username ? (
                          <FieldError>{errors.username}</FieldError>
                        ) : (
                          <FieldDescription>{t("invite.usernameHelp")}</FieldDescription>
                        )}
                      </Field>

                      <Field data-invalid={!!errors.password || undefined}>
                        <FieldLabel htmlFor="invite-password">{t("invite.password")}</FieldLabel>
                        <InputGroup>
                          <InputGroupInput
                            id="invite-password"
                            type={showPw ? "text" : "password"}
                            value={form.password}
                            autoComplete="new-password"
                            onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                            aria-invalid={!!errors.password || undefined}
                          />
                          <InputGroupAddon align="inline-end">
                            <InputGroupButton
                              size="icon-xs"
                              aria-label={t("auth.togglePassword")}
                              onClick={() => setShowPw((v) => !v)}
                            >
                              <HugeiconsIcon icon={showPw ? ViewOffIcon : ViewIcon} />
                            </InputGroupButton>
                          </InputGroupAddon>
                        </InputGroup>
                        {errors.password && <FieldError>{errors.password}</FieldError>}
                      </Field>

                      <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                        {submitting && <Spinner />}
                        {t("invite.accept")}
                      </Button>
                    </FieldGroup>
                  </form>

                  {githubOAuth && (
                    <>
                      <FieldSeparator className="text-xs *:data-[slot=field-separator-content]:bg-card">
                        {t("auth.orContinueWith")}
                      </FieldSeparator>
                      <Button
                        variant="outline"
                        size="lg"
                        className="w-full"
                        onClick={() => void acceptWithGitHub()}
                      >
                        <HugeiconsIcon icon={GithubIcon} />
                        {t("auth.github")}
                      </Button>
                    </>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("invite.haveAccount")}{" "}
            <Link to="/login" className="text-foreground underline underline-offset-2">
              {t("auth.signIn")}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

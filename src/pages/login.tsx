import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, GithubIcon, ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons";
import { z } from "zod";
import { signIn, useSession } from "@/lib/auth-client";
import { Logo } from "@/components/logo";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { toneClasses } from "@/lib/agent-status";

/**
 * Password + GitHub only.
 *
 * The design also shows a "Continue with SSO (SAML)" button. That is a Better
 * Auth plugin, independent of the harness, and is explicitly deferred — a
 * third button that 404s would be worse than its absence.
 */
export function LoginPage() {
  const { t } = useTranslation();
  // t() inside the component so the messages re-resolve on language change.
  const loginSchema = z.object({
    username: z.string().min(1, t("auth.usernameRequired")),
    password: z.string().min(1, t("auth.passwordRequired")),
  });
  const { data: session } = useSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirect") || "/channels";

  const [formData, setFormData] = useState({ username: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [githubOAuth, setGithubOAuth] = useState(false);

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((c) => setGithubOAuth(c.githubOAuth))
      .catch(() => {});
  }, []);

  if (session) {
    navigate(redirectTo, { replace: true });
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setErrors({});

    const result = loginSchema.safeParse(formData);
    if (!result.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        fieldErrors[String(issue.path[0])] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }

    setSubmitting(true);
    try {
      const res = await signIn.username({
        username: formData.username,
        password: formData.password,
      });
      if (res.error) {
        setError(res.error.message ?? t("auth.signInFailed"));
        return;
      }
      navigate(redirectTo);
    } catch {
      setError(t("auth.unexpectedError"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGitHubLogin() {
    await signIn.social({ provider: "github", callbackURL: redirectTo });
  }

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      <div className="fixed top-4 right-4 z-50 flex gap-1.5">
        <LanguageSwitcher />
        <ThemeToggle />
      </div>

      {/* Form side */}
      <div className="flex flex-1 items-center justify-center px-6 py-10">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <Logo />

          <Card>
            <CardHeader>
              <h1 className="text-xl font-semibold">{t("auth.title")}</h1>
              <CardDescription>{t("auth.subtitle")}</CardDescription>
            </CardHeader>

            <CardContent className="flex flex-col gap-5">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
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

              <form onSubmit={handleSubmit}>
                <FieldGroup className="gap-4">
                  <Field data-invalid={!!errors.username || undefined}>
                    <FieldLabel htmlFor="login-username">{t("auth.usernameLabel")}</FieldLabel>
                    <Input
                      id="login-username"
                      value={formData.username}
                      onChange={(e) =>
                        setFormData((prev) => ({ ...prev, username: e.target.value }))
                      }
                      placeholder={t("auth.usernamePlaceholder")}
                      autoComplete="username"
                      aria-invalid={!!errors.username || undefined}
                    />
                    {errors.username && <FieldError>{errors.username}</FieldError>}
                  </Field>

                  <Field data-invalid={!!errors.password || undefined}>
                    <FieldLabel htmlFor="login-password">{t("auth.passwordLabel")}</FieldLabel>
                    <InputGroup>
                      <InputGroupInput
                        id="login-password"
                        type={showPw ? "text" : "password"}
                        value={formData.password}
                        onChange={(e) =>
                          setFormData((prev) => ({ ...prev, password: e.target.value }))
                        }
                        placeholder={t("auth.passwordPlaceholder")}
                        autoComplete="current-password"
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

                  {/* Better Auth's cookie lifetime is server-configured, so this is a
                   * statement of what already happens rather than a control. It stays
                   * because its absence reads as "you will be signed out". */}
                  <Field orientation="horizontal">
                    <Checkbox id="login-keep" defaultChecked disabled />
                    <FieldLabel htmlFor="login-keep" className="font-normal">
                      {t("auth.keepSignedIn")}
                    </FieldLabel>
                  </Field>

                  <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                    {submitting && <Spinner />}
                    {submitting ? t("auth.loading") : t("auth.signIn")}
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
                    onClick={handleGitHubLogin}
                  >
                    <HugeiconsIcon icon={GithubIcon} />
                    {t("auth.github")}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>

          <p className="text-xs leading-relaxed text-muted-foreground">{t("auth.inviteOnly")}</p>
        </div>
      </div>

      {/* Brand side. A container query would be wrong here — this pane is a
       * function of the viewport, not of a parent box — so it is the one media
       * query on the screen, hiding the pane below the `lg` breakpoint. */}
      <aside className="hidden flex-1 items-center justify-center border-l bg-muted/40 p-10 lg:flex">
        <div className="w-full max-w-md">
          <p className="mb-2.5 text-xs tracking-wider text-muted-foreground uppercase">
            {t("auth.pitchEyebrow")}
          </p>
          <p className="text-xl leading-snug font-semibold">{t("auth.pitchHeadline")}</p>

          <div className="mt-5 overflow-hidden rounded-2xl border bg-card">
            <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-2.5 rounded-full bg-muted-foreground/30" />
              ))}
              <span className="ml-1 text-xs text-muted-foreground">@scout · attached</span>
            </div>
            <div className="px-3.5 py-3 text-xs leading-7">
              <div className="text-muted-foreground">✷ claude-code · gVisor sandbox</div>
              <div className="mt-1.5">
                <span className={toneClasses.success.text}>⏺</span> Read(
                <span className={toneClasses.warning.text}>src/db/schema.ts</span>){" "}
                <span className="text-muted-foreground">→ 340 lines</span>
              </div>
              <div>
                <span className={toneClasses.success.text}>⏺</span> Ran(
                <span className={toneClasses.warning.text}>npm test</span>){" "}
                <span className="text-muted-foreground">→ 34 passed</span>
              </div>
              <div className="mt-1.5">
                ❯{" "}
                <span className="inline-block h-3.5 w-2 animate-pulse bg-foreground align-middle" />
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-4 text-xs text-muted-foreground">
            <span>· {t("auth.pitchRealTerminal")}</span>
            <span>· {t("auth.pitchSandboxed")}</span>
            <span>· {t("auth.pitchApproved")}</span>
          </div>
        </div>
      </aside>
    </div>
  );
}

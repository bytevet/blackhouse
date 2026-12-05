import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  DatabaseIcon,
  FileSearchIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  Globe02Icon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SquareDashedIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { z } from "zod";
import { client, unwrap } from "@/lib/api";
import { useResource } from "@/hooks/use-resource";
import { useRuntimes } from "@/hooks/use-runtimes";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";

interface BlueprintRow {
  id: string;
  name: string;
  description: string | null;
  cli: string;
  image: string | null;
  sandboxRuntime: string;
  egressPolicy: string;
}

type EgressPolicy = "allowlist" | "open" | "none";

/** A glyph per CLI, matching the mockup's per-blueprint icons. */
function blueprintIcon(cli: string) {
  switch (cli) {
    case "claude-code":
      return FileSearchIcon;
    case "codex":
      return GitPullRequestIcon;
    case "antigravity":
      return DatabaseIcon;
    default:
      return SquareDashedIcon;
  }
}

const handleSchema = z
  .string()
  .min(2)
  .max(32)
  // Mirrors `handleSchema` in `server/api/agents.ts`. Mention parsing,
  // the unique index and this field must agree on what a handle looks like.
  .regex(/^[a-z0-9][a-z0-9_-]*$/);

/** Shared look for the selectable option cards (blueprint, runtime, egress). */
const optionCard =
  "flex rounded-2xl border bg-card text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-card";
const optionCardSelected = "border-primary bg-primary/5 hover:bg-primary/5";

/**
 * Two-step wizard: pick a blueprint, then configure the instance.
 *
 * The split is not cosmetic — step 1 chooses the defaults that step 2 shows,
 * so presenting both at once would mean rendering a form whose values change
 * under the user as they scroll.
 */
export function CreateAgentPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  /**
   * Creating an agent is a step inside the roster, not a place of its own, so
   * it renders as a modal over `/agents` rather than replacing the screen. The
   * URL is still `/agents/new` — the route is nested under the roster and this
   * is its outlet — so the link stays shareable and Back still works. Closing
   * means returning to the list underneath, which is exactly what dismissing a
   * dialog should do.
   */
  /**
   * Dismissing goes *back*, not to a fixed URL.
   *
   * The dialog opens over whichever room you were in, so returning to that room
   * is the whole contract — sending everyone to a hard-coded page would undo it.
   * The fallback covers a direct load, where there is no history entry to pop.
   */
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/channels", { replace: true });
  };

  const [step, setStep] = useState<1 | 2>(1);
  const [blueprintId, setBlueprintId] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [gitRepoUrl, setGitRepoUrl] = useState("");
  const [gitBranch, setGitBranch] = useState("main");
  const [runtime, setRuntime] = useState<string | null>(null);
  const [egress, setEgress] = useState<EgressPolicy | null>(null);
  const [budget, setBudget] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const blueprints = useResource<BlueprintRow[]>(
    async () => unwrap<BlueprintRow[]>(await client.api.settings.blueprints.$get()),
    [],
  );
  const availability = useRuntimes();

  const selected = blueprints.data?.find((b) => b.id === blueprintId) ?? null;
  const runtimes = availability.tiers;
  // Inherit the blueprint's defaults until the user overrides them, so the
  // form always shows what would actually happen if they pressed Create now.
  const effectiveRuntime = runtime ?? selected?.sandboxRuntime ?? "auto";
  const effectiveEgress = (egress ?? selected?.egressPolicy ?? "allowlist") as EgressPolicy;

  async function submit() {
    const nextErrors: Record<string, string> = {};
    if (!handleSchema.safeParse(handle).success) nextErrors.handle = t("createAgent.handleInvalid");
    if (!displayName.trim()) nextErrors.displayName = t("createAgent.displayNameRequired");
    if (gitRepoUrl.trim() && !/^https?:\/\/|^git@/.test(gitRepoUrl.trim())) {
      nextErrors.gitRepoUrl = t("createAgent.repoInvalid");
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || !blueprintId) return;

    const dollars = Number.parseFloat(budget);
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await unwrap<{ id: string }>(
        await client.api.agents.$post({
          json: {
            handle,
            displayName: displayName.trim(),
            blueprintId,
            gitRepoUrl: gitRepoUrl.trim() || null,
            gitBranch: gitBranch.trim() || "main",
            sandboxRuntime: effectiveRuntime as "auto" | "runc" | "runsc" | "kata",
            egressPolicy: effectiveEgress,
            dailyBudgetCents:
              Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null,
          },
        }),
      );
      navigate(`/agents/${created.id}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const stepDot = (n: number, active: boolean) => (
    <span
      className={cn(
        "grid size-6 flex-none place-items-center rounded-full text-xs font-semibold",
        active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {n}
    </span>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("createAgent.title")}</DialogTitle>
          <DialogDescription>
            {selected ? selected.name : t("createAgent.pickBlueprintHint")}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-6 flex flex-col gap-4 overflow-y-auto px-6">
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "flex items-center gap-2 text-sm font-medium",
                step === 1 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {stepDot(1, true)}
              {t("createAgent.step1")}
            </div>
            <div className="h-px flex-1 bg-border" />
            <div
              className={cn(
                "flex items-center gap-2 text-sm font-medium",
                step === 2 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {stepDot(2, step === 2)}
              {t("createAgent.step2")}
            </div>
          </div>

          {submitError && (
            <Alert variant="destructive">
              <AlertTitle>{t("createAgent.failed")}</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
              <AlertAction>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("common.close")}
                  onClick={() => setSubmitError(null)}
                >
                  <HugeiconsIcon icon={Cancel01Icon} />
                </Button>
              </AlertAction>
            </Alert>
          )}

          {step === 1 ? (
            <>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("createAgent.blueprintBlurb")}
              </p>

              {blueprints.loading && !blueprints.data ? (
                <div className="grid place-items-center p-10" aria-busy="true">
                  <Spinner aria-label={t("common.loading")} className="size-5" />
                </div>
              ) : (blueprints.data ?? []).length === 0 ? (
                <Alert className={toneClasses.warning.soft}>
                  <AlertTitle>{t("createAgent.noBlueprints")}</AlertTitle>
                  <AlertDescription>{t("createAgent.noBlueprintsBody")}</AlertDescription>
                </Alert>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {(blueprints.data ?? []).map((bp) => {
                    const sel = bp.id === blueprintId;
                    return (
                      <button
                        key={bp.id}
                        type="button"
                        aria-pressed={sel}
                        onClick={() => setBlueprintId(bp.id)}
                        className={cn(
                          optionCard,
                          "items-start gap-3 p-3.5",
                          sel && optionCardSelected,
                        )}
                      >
                        <span className="grid size-10 flex-none place-items-center rounded-xl border bg-muted text-muted-foreground">
                          <HugeiconsIcon icon={blueprintIcon(bp.cli)} className="size-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{bp.name}</span>
                            <Badge variant="outline" className={toneClasses.info.soft}>
                              {bp.cli}
                            </Badge>
                          </span>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {bp.description ?? t("createAgent.noDescription")}
                          </span>
                          <span className="mt-2 flex flex-wrap gap-1.5">
                            <Badge variant="outline" className="text-muted-foreground">
                              {bp.image ?? t("createAgent.builtImage")}
                            </Badge>
                            <Badge variant="outline" className="text-muted-foreground">
                              sandbox {bp.sandboxRuntime}
                            </Badge>
                            <Badge variant="outline" className="text-muted-foreground">
                              egress {bp.egressPolicy}
                            </Badge>
                          </span>
                        </span>
                        <span
                          className={cn(
                            "grid size-6 flex-none place-items-center rounded-full bg-primary text-primary-foreground",
                            !sel && "invisible",
                          )}
                        >
                          <HugeiconsIcon icon={Tick02Icon} className="size-3.5" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={!!errors.handle || undefined}>
                  <FieldLabel htmlFor="create-agent-handle">{t("createAgent.handle")}</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <InputGroupText className="text-primary">@</InputGroupText>
                    </InputGroupAddon>
                    <InputGroupInput
                      id="create-agent-handle"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value.toLowerCase())}
                      placeholder="scout"
                      autoComplete="off"
                      required
                      aria-invalid={!!errors.handle || undefined}
                    />
                  </InputGroup>
                  {errors.handle && <FieldError>{errors.handle}</FieldError>}
                </Field>
                <Field data-invalid={!!errors.displayName || undefined}>
                  <FieldLabel htmlFor="create-agent-display-name">
                    {t("createAgent.displayName")}
                  </FieldLabel>
                  <Input
                    id="create-agent-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Scout"
                    autoComplete="off"
                    required
                    aria-invalid={!!errors.displayName || undefined}
                  />
                  {errors.displayName && <FieldError>{errors.displayName}</FieldError>}
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={!!errors.gitRepoUrl || undefined}>
                  <FieldLabel htmlFor="create-agent-repo">{t("createAgent.repo")}</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <HugeiconsIcon icon={GitBranchIcon} />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="create-agent-repo"
                      value={gitRepoUrl}
                      onChange={(e) => setGitRepoUrl(e.target.value)}
                      placeholder="https://github.com/acme/storefront"
                      autoComplete="off"
                      aria-invalid={!!errors.gitRepoUrl || undefined}
                    />
                  </InputGroup>
                  {errors.gitRepoUrl ? (
                    <FieldError>{errors.gitRepoUrl}</FieldError>
                  ) : (
                    <FieldDescription>{t("createAgent.repoHelp")}</FieldDescription>
                  )}
                </Field>
                <Field>
                  <FieldLabel htmlFor="create-agent-branch">{t("createAgent.branch")}</FieldLabel>
                  <Input
                    id="create-agent-branch"
                    value={gitBranch}
                    onChange={(e) => setGitBranch(e.target.value)}
                    placeholder="main"
                  />
                </Field>
              </div>

              {/* Sandbox runtime. Unavailable runtimes stay visible and
                  unselectable rather than being hidden: silently omitting
                  gVisor on a macOS host would let someone believe they had
                  isolation they never asked for and never got. */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span id="create-agent-runtime" className="text-sm font-medium">
                    {t("createAgent.sandboxRuntime")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {availability.data
                      ? t("createAgent.detectedOnHost")
                      : t("createAgent.detecting")}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-labelledby="create-agent-runtime"
                  className="flex flex-col gap-2"
                >
                  {runtimes.map((rt) => {
                    const sel = effectiveRuntime === rt.id && rt.available;
                    return (
                      <button
                        key={rt.id}
                        type="button"
                        role="radio"
                        aria-checked={sel}
                        disabled={!rt.available}
                        onClick={() => rt.available && setRuntime(rt.id)}
                        className={cn(
                          optionCard,
                          "items-start gap-3 p-3",
                          sel && optionCardSelected,
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid size-4 flex-none place-items-center rounded-full border-2",
                            sel ? "border-primary bg-primary" : "border-input",
                          )}
                        >
                          {sel && <span className="size-1.5 rounded-full bg-primary-foreground" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                "font-medium",
                                !rt.available && "text-muted-foreground",
                              )}
                            >
                              {rt.name}
                            </span>
                            <Badge
                              variant="outline"
                              className={toneClasses[rt.available ? "success" : "neutral"].soft}
                            >
                              {t(rt.available ? "runtimes.available" : "runtimes.unavailable")}
                            </Badge>
                          </span>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {t(rt.noteKey)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Network egress */}
              <div className="flex flex-col gap-2">
                <span id="create-agent-egress" className="text-sm font-medium">
                  {t("createAgent.egress")}
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="create-agent-egress"
                  className="grid gap-2 sm:grid-cols-3"
                >
                  {(
                    [
                      ["allowlist", ShieldCheckIcon],
                      ["open", Globe02Icon],
                      ["none", ShieldOffIcon],
                    ] as const
                  ).map(([id, icon]) => {
                    const sel = effectiveEgress === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={sel}
                        onClick={() => setEgress(id)}
                        className={cn(optionCard, "flex-col gap-1 p-3", sel && optionCardSelected)}
                      >
                        <HugeiconsIcon
                          icon={icon}
                          className={cn("mb-1 size-4", sel && "text-primary")}
                        />
                        <span className="font-medium">
                          {t(`createAgent.egressOptions.${id}.name`)}
                        </span>
                        <span className="text-xs leading-snug text-muted-foreground">
                          {t(`createAgent.egressOptions.${id}.note`)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Daily budget */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-muted/50 p-3.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{t("createAgent.budget")}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {t("createAgent.budgetHelp")}
                  </div>
                </div>
                <InputGroup className="w-32">
                  <InputGroupAddon>
                    <InputGroupText>$</InputGroupText>
                  </InputGroupAddon>
                  <InputGroupInput
                    type="number"
                    min={0}
                    step={1}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder={t("createAgent.budgetUncapped")}
                    aria-label={t("createAgent.budget")}
                  />
                </InputGroup>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="sm:items-center">
          {step === 2 && (
            <Button variant="ghost" onClick={() => setStep(1)} className="sm:mr-auto">
              {t("common.back")}
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          {step === 1 ? (
            <Button disabled={!blueprintId} onClick={() => setStep(2)}>
              {t("createAgent.continue")}
            </Button>
          ) : (
            <Button disabled={submitting} onClick={() => void submit()}>
              {submitting && <Spinner />}
              {t("createAgent.create")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

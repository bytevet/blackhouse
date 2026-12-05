import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  DatabaseIcon,
  Delete02Icon,
  FileSearchIcon,
  GitPullRequestIcon,
  Note01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
  SquareDashedIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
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
import { Card, CardContent, CardFooter } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toneClasses } from "@/lib/agent-status";
import { client, unwrap } from "@/lib/api";
import { useResource } from "@/hooks/use-resource";
import { useSession } from "@/lib/auth-client";
import { SettingsHeader } from "@/layouts/settings-layout";
import { timeAgo } from "@/lib/time";
import { AGENT_PRESETS, PRESET_OPTIONS, type PresetId } from "@server/agents/cli-presets";
// The chip-and-input editor the egress screen is built around. Shared rather
// than re-cut here so a host typed in one place is tidied the same way in the
// other — this form seeds the list, that page edits what the proxy reads.
import { AllowlistEditor } from "./egress";

type EgressPolicy = "none" | "allowlist" | "open";

const EGRESS_POLICIES: EgressPolicy[] = ["none", "allowlist", "open"];

interface BlueprintRow {
  id: string;
  name: string;
  description: string | null;
  cli: PresetId;
  agentCommand: string | null;
  image: string | null;
  dockerfileContent: string | null;
  /**
   * Null for a blueprint that names a prebuilt image and has never been built
   * here — which is every seeded blueprint, so it is the common case, not an
   * edge one. The column is nullable server-side; typing it `string` let
   * `blueprints.build.null` render as a raw i18n key in the card footer.
   */
  imageBuildStatus: string | null;
  /** Whatever the daemon streamed back, or the error that ended the build. */
  imageBuildLog: string | null;
  /**
   * The column is `last_built_at` and the list endpoint returns the whole row,
   * so this is `lastBuiltAt` — there is no `imageBuild` prefix on it, unlike
   * its two neighbours. Only set once a build has succeeded here; a failure
   * leaves the previous success's timestamp standing, which is why it is read
   * only in the `success` branch below.
   */
  lastBuiltAt: string | null;
  sandboxRuntime: string;
  egressPolicy: EgressPolicy;
  /**
   * A creation-time seed, not the live allowlist. It is copied into
   * blueprint-scoped `egress_rules` once — on the first agent start, or from
   * the button in Settings → Egress — and the rules are what the proxy reads
   * from then on.
   */
  egressAllowlist: string[] | null;
  /** Each one starts a real service inside the sandbox; both default off. */
  enableIde: boolean;
  enableBrowser: boolean;
}

interface DraftState {
  id: string | null;
  name: string;
  cli: PresetId;
  agentCommand: string;
  dockerfileContent: string;
  egressPolicy: EgressPolicy;
  egressAllowlist: string[];
  enableIde: boolean;
  enableBrowser: boolean;
}

const EMPTY_DRAFT: DraftState = {
  id: null,
  name: "",
  cli: "claude-code",
  agentCommand: AGENT_PRESETS["claude-code"].agentCommand,
  dockerfileContent: "",
  // Matches the column defaults: an allowlist policy with nothing on it yet,
  // and neither service running. A new blueprint must not be heavier than the
  // one an operator would have got before these switches existed.
  egressPolicy: "allowlist",
  egressAllowlist: [],
  enableIde: false,
  enableBrowser: false,
};

function cliIcon(cli: string) {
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

const buildTone = {
  none: "neutral",
  building: "info",
  success: "success",
  error: "danger",
} as const;

type BuildState = keyof typeof buildTone;

/**
 * Narrow the nullable, free-text build status to one of the four states we
 * have a label and a tone for.
 *
 * Null is the ordinary case, not an edge one: a blueprint that names a
 * prebuilt image has never been built here. Interpolating the raw value into
 * the translation key rendered `blueprints.build.null` verbatim in the card
 * footer — which is also why this returns a `BuildState` rather than a string,
 * so `t()` keeps checking the key against `en.json`.
 *
 * The runner writes `built` and `failed` while this vocabulary (and
 * `blueprints.build.*`) says `success` and `error`, so both spellings are
 * folded in here rather than in a second table beside `buildTone`. Without the
 * fold every finished build — including a failed one — falls through to
 * `none` and reads as "not built", which is how a build failure managed to
 * look like a build that never ran.
 */
function buildState(status: string | null): BuildState {
  if (status === "built") return "success";
  if (status === "failed") return "error";
  return status && status in buildTone ? (status as BuildState) : "none";
}

/**
 * The build outcome, at the density a card footer can afford: the chip, plus
 * the one detail the state raises a question about. A failure asks "why?", so
 * it gets the control that opens the log; a success asks "how stale is this?",
 * so it gets the time. `building` gets a spinner because a static chip alone
 * reads like a state the build has settled in.
 */
function BuildStatus({ row, onShowLog }: { row: BlueprintRow; onShowLog: () => void }) {
  const { t } = useTranslation();
  const state = buildState(row.imageBuildStatus);

  return (
    <>
      <Badge variant="outline" className={toneClasses[buildTone[state]].soft}>
        {t(`blueprints.build.${state}` as const)}
      </Badge>
      {state === "building" && <Spinner aria-label={t("blueprints.build.building")} />}
      {state === "success" && row.lastBuiltAt && (
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {t("blueprints.builtWhen", { when: timeAgo(row.lastBuiltAt) })}
        </span>
      )}
      {state === "error" && (
        <Button variant="ghost" size="xs" onClick={onShowLog}>
          <HugeiconsIcon icon={Note01Icon} className="size-3" />
          {t("blueprints.viewLog")}
        </Button>
      )}
    </>
  );
}

/** One sandbox service: the switch, its name, and what running it costs. */
function ServiceToggle({
  checked,
  onChange,
  title,
  help,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  help: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 flex-none">
        <Switch
          size="sm"
          checked={checked}
          onCheckedChange={onChange}
          // The visible name is to the right; this is the control's own.
          aria-label={title}
        />
      </div>
      <div className="min-w-0">
        <div className="text-sm">{title}</div>
        <div className="mt-0.5 text-xs leading-normal text-muted-foreground">{help}</div>
      </div>
    </div>
  );
}

/**
 * Blueprints — the reusable agent definitions the create-agent wizard starts
 * from. Reads are open to any member; every mutation is admin-only on the
 * server, so the controls are hidden rather than left to fail with a 403.
 */
export function BlueprintsPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";

  const [draft, setDraft] = useState<DraftState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BlueprintRow | null>(null);
  const [logId, setLogId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const blueprints = useResource<BlueprintRow[]>(
    async () => unwrap<BlueprintRow[]>(await client.api.settings.blueprints.$get()),
    [],
  );

  // Looked up rather than held: a rebuild reloads the list under an open
  // dialog, and a snapshot taken on click would keep showing the log of the
  // build the user just replaced. It also closes itself if the row goes away.
  const logRow = (blueprints.data ?? []).find((bp) => bp.id === logId) ?? null;

  async function save() {
    if (!draft) return;
    setBusy(true);
    setActionError(null);
    try {
      const json = {
        cli: draft.cli,
        name: draft.name.trim(),
        agentCommand: draft.agentCommand.trim() || undefined,
        dockerfileContent: draft.dockerfileContent.trim() || null,
        egressPolicy: draft.egressPolicy,
        egressAllowlist: draft.egressAllowlist,
        enableIde: draft.enableIde,
        enableBrowser: draft.enableBrowser,
      };
      const res = draft.id
        ? await client.api.settings.blueprints[":id"].$put({ param: { id: draft.id }, json })
        : await client.api.settings.blueprints.$post({ json });
      await unwrap(res);
      setDraft(null);
      blueprints.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function destroy(row: BlueprintRow) {
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(await client.api.settings.blueprints[":id"].$delete({ param: { id: row.id } }));
      setConfirmDelete(null);
      blueprints.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function build(row: BlueprintRow) {
    setBusy(true);
    setActionError(null);
    try {
      await unwrap(
        await client.api.settings.blueprints[":id"].build.$post({ param: { id: row.id } }),
      );
      blueprints.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  /** Pull the shipped Dockerfile for a preset into the editor. */
  async function loadDefaultDockerfile(cli: PresetId) {
    try {
      const text = await unwrap<string>(
        await client.api.settings["default-dockerfile"].$get({ query: { preset: cli } }),
      );
      setDraft((current) => (current ? { ...current, dockerfileContent: text } : current));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  const cliItems = PRESET_OPTIONS.map((preset) => ({
    value: preset.id,
    label: preset.displayName,
  }));
  const policyItems = EGRESS_POLICIES.map((policy) => ({
    value: policy,
    label: t(`blueprints.policy.${policy}` as const),
  }));

  return (
    <div className="flex flex-col gap-5">
      <SettingsHeader
        title={t("blueprints.title")}
        description={t("blueprints.description")}
        action={
          isAdmin ? (
            <Button size="sm" onClick={() => setDraft(EMPTY_DRAFT)}>
              <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
              {t("blueprints.new")}
            </Button>
          ) : undefined
        }
      />

      {(blueprints.error || actionError) && (
        <Alert variant="destructive">
          <AlertTitle>{t("blueprints.failed")}</AlertTitle>
          <AlertDescription>{actionError ?? blueprints.error}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="xs" onClick={() => setActionError(null)}>
              {t("common.close")}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {blueprints.loading && !blueprints.data ? (
        <div className="grid place-items-center p-10" aria-busy="true">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(blueprints.data ?? []).map((bp) => (
            <Card key={bp.id} size="sm" data-testid={`blueprint-card-${bp.id}`}>
              <CardContent className="flex flex-1 flex-col gap-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 flex-none place-items-center rounded-xl bg-muted text-muted-foreground">
                    <HugeiconsIcon icon={cliIcon(bp.cli)} className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{bp.name}</div>
                    <div className="text-xs text-muted-foreground">{bp.cli}</div>
                  </div>
                </div>

                <p className="min-h-8 text-xs leading-normal text-muted-foreground">
                  {bp.description ?? t("blueprints.noDescription")}
                </p>

                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline">{bp.image ?? t("blueprints.builtImage")}</Badge>
                  <Badge variant="outline">{bp.sandboxRuntime}</Badge>
                  <Badge variant="outline">{bp.egressPolicy}</Badge>
                  {bp.enableIde && <Badge variant="outline">ide</Badge>}
                  {bp.enableBrowser && <Badge variant="outline">browser</Badge>}
                </div>
              </CardContent>

              <CardFooter className="flex-wrap gap-1.5 border-t">
                <BuildStatus row={bp} onShowLog={() => setLogId(bp.id)} />
                {isAdmin && (
                  <span className="ml-auto flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("blueprints.buildImage")}
                      disabled={busy || buildState(bp.imageBuildStatus) === "building"}
                      onClick={() => void build(bp)}
                    >
                      <HugeiconsIcon icon={Wrench01Icon} className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("common.edit")}
                      onClick={() =>
                        setDraft({
                          id: bp.id,
                          name: bp.name,
                          cli: bp.cli,
                          agentCommand: bp.agentCommand ?? "",
                          dockerfileContent: bp.dockerfileContent ?? "",
                          egressPolicy: bp.egressPolicy,
                          egressAllowlist: bp.egressAllowlist ?? [],
                          enableIde: bp.enableIde,
                          enableBrowser: bp.enableBrowser,
                        })
                      }
                    >
                      <HugeiconsIcon icon={PencilEdit02Icon} className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("common.delete")}
                      onClick={() => setConfirmDelete(bp)}
                    >
                      <HugeiconsIcon icon={Delete02Icon} className="size-4" />
                    </Button>
                  </span>
                )}
              </CardFooter>
            </Card>
          ))}

          {isAdmin && (
            <button
              type="button"
              onClick={() => setDraft(EMPTY_DRAFT)}
              className="grid min-h-36 cursor-pointer place-items-center rounded-4xl border border-dashed border-border text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex flex-col items-center gap-2">
                <HugeiconsIcon icon={PlusSignIcon} className="size-5" />
                {t("blueprints.new")}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Create / edit */}
      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("blueprints.edit") : t("blueprints.new")}</DialogTitle>
            <DialogDescription>{t("blueprints.dialogDescription")}</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="blueprint-name">{t("blueprints.name")}</FieldLabel>
                  <Input
                    id="blueprint-name"
                    required
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="repo-summariser"
                  />
                </Field>
                <Field>
                  <FieldLabel>{t("blueprints.cli")}</FieldLabel>
                  <Select
                    items={cliItems}
                    value={draft.cli}
                    onValueChange={(cli) => {
                      if (!cli) return;
                      // Switching CLI re-seeds the command: it is the sidecar
                      // adapter key *and* the process the entrypoint execs, so a
                      // stale command from the previous CLI would never start.
                      setDraft({
                        ...draft,
                        cli: cli as PresetId,
                        agentCommand: AGENT_PRESETS[cli as PresetId].agentCommand,
                      });
                    }}
                  >
                    <SelectTrigger className="w-full" aria-label={t("blueprints.cli")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {cliItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{t("blueprints.cliHelp")}</FieldDescription>
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="blueprint-command">{t("blueprints.agentCommand")}</FieldLabel>
                <Input
                  id="blueprint-command"
                  value={draft.agentCommand}
                  onChange={(e) => setDraft({ ...draft, agentCommand: e.target.value })}
                  placeholder="claude --dangerously-skip-permissions"
                />
                <FieldDescription>{t("blueprints.agentCommandHelp")}</FieldDescription>
              </Field>

              <Field>
                <FieldLabel>{t("blueprints.egressPolicy")}</FieldLabel>
                <Select
                  items={policyItems}
                  value={draft.egressPolicy}
                  onValueChange={(egressPolicy) => {
                    if (egressPolicy)
                      setDraft({ ...draft, egressPolicy: egressPolicy as EgressPolicy });
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={t("blueprints.egressPolicy")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {policyItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{t("blueprints.egressPolicyHelp")}</FieldDescription>
              </Field>

              {/* Not a dismissible aside: `open` is the one policy under which
                  nothing below is consulted, and the list stays editable so a
                  blueprint can be moved back off `open` without retyping it. */}
              {draft.egressPolicy === "open" && (
                <Alert className={toneClasses.warning.soft}>
                  <AlertDescription className="text-current">
                    {t("blueprints.egressOpenWarning")}
                  </AlertDescription>
                </Alert>
              )}

              <Field>
                <FieldLabel>{t("blueprints.egressAllowlist")}</FieldLabel>
                <AllowlistEditor
                  hosts={draft.egressAllowlist}
                  empty={t("blueprints.egressAllowlistEmpty")}
                  label={t("blueprints.egressAllowlistLabel")}
                  onAdd={(host) =>
                    setDraft({ ...draft, egressAllowlist: [...draft.egressAllowlist, host] })
                  }
                  onRemove={(_host, index) =>
                    setDraft({
                      ...draft,
                      egressAllowlist: draft.egressAllowlist.filter((_, i) => i !== index),
                    })
                  }
                />
                <FieldDescription>{t("blueprints.egressAllowlistHelp")}</FieldDescription>
              </Field>

              {/* Deliberately not a `Field`: two controls under one label would
                  leave the label pointing at whichever switch came first. */}
              <div>
                <div className="text-sm font-semibold">{t("blueprints.services")}</div>
                <p className="mt-1 text-xs leading-normal text-muted-foreground">
                  {t("blueprints.servicesHelp")}
                </p>
                <div className="mt-2.5 flex flex-col gap-2.5">
                  <ServiceToggle
                    checked={draft.enableIde}
                    onChange={(enableIde) => setDraft({ ...draft, enableIde })}
                    title={t("blueprints.enableIde")}
                    help={t("blueprints.enableIdeHelp")}
                  />
                  <ServiceToggle
                    checked={draft.enableBrowser}
                    onChange={(enableBrowser) => setDraft({ ...draft, enableBrowser })}
                    title={t("blueprints.enableBrowser")}
                    help={t("blueprints.enableBrowserHelp")}
                  />
                </div>
              </div>

              <Field>
                <FieldLabel htmlFor="blueprint-dockerfile">{t("blueprints.dockerfile")}</FieldLabel>
                <Textarea
                  id="blueprint-dockerfile"
                  value={draft.dockerfileContent}
                  onChange={(e) => setDraft({ ...draft, dockerfileContent: e.target.value })}
                  rows={10}
                  className="text-xs"
                  placeholder="FROM node:24-slim"
                />
                <FieldDescription>{t("blueprints.dockerfileHelp")}</FieldDescription>
              </Field>

              <div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadDefaultDockerfile(draft.cli)}
                >
                  {t("blueprints.loadDefault")}
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {busy && <Spinner />}
              {draft?.id ? t("common.save") : t("common.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Build log */}
      <Dialog open={logRow !== null} onOpenChange={(open) => !open && setLogId(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("blueprints.buildLog")}</DialogTitle>
            {logRow && (
              <DialogDescription>
                {t("blueprints.buildLogDescription", { name: logRow.name })}
              </DialogDescription>
            )}
          </DialogHeader>
          {logRow &&
            (logRow.imageBuildLog?.trim() ? (
              // Docker writes one long line as readily as a hundred short
              // ones, and the failure is usually the long one. `pre-wrap`
              // keeps the newlines that are there; `wrap-anywhere` breaks a run
              // with nothing to break on — an image digest, a path — instead
              // of letting it push the dialog sideways.
              <pre
                data-testid="blueprint-build-log"
                tabIndex={0}
                aria-label={t("blueprints.buildLog")}
                className="m-0 max-h-[min(52vh,420px)] overflow-auto rounded-xl border border-border bg-muted px-3.5 py-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {logRow.imageBuildLog}
              </pre>
            ) : (
              // A build that failed before the daemon said anything still has to
              // account for itself; an empty box would read as a UI fault.
              <p className="text-sm text-muted-foreground">{t("blueprints.buildLogEmpty")}</p>
            ))}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLogId(null)}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("blueprints.deleteTitle")}</AlertDialogTitle>
            {confirmDelete && (
              <AlertDialogDescription>
                {t("blueprints.deleteBody", { name: confirmDelete.name })}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => confirmDelete && void destroy(confirmDelete)}
            >
              {busy && <Spinner />}
              {t("common.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

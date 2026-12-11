import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  BubbleChatIcon,
  GridViewIcon,
  Login01Icon,
  MoreVerticalIcon,
  PlayIcon,
  RotateClockwiseIcon,
  ShieldAlertIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  agentActivityConfig,
  agentStatusConfig,
  toneClasses,
  type StatusTone,
} from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type {
  AgentBlueprint,
  AgentDetail,
  EffectiveEgress,
  RuntimeAvailability,
} from "./agent-data";
import {
  describeBudget,
  describeEgress,
  describeRuntime,
  formatCents,
  initialsOf,
} from "./agent-facts";
import { StatusPill } from "./status-pill";

/**
 * Identity and posture, in one band under the top bar.
 *
 * The four meta blocks are ordered by how badly a wrong assumption hurts:
 * which blueprint this came from, what sandbox it *actually* got, what it can
 * reach on the network, and how much of today's money is gone.
 */
export interface AgentHeaderProps {
  agent: AgentDetail;
  /** `GET /api/agents/:id/blueprint`, or null while it loads / if it fails. */
  blueprint: AgentBlueprint | null;
  /** `GET /api/agents/runtimes`, or null while it loads / if it fails. */
  runtimes: RuntimeAvailability | null;
  /**
   * The **resolved** egress policy, or null while it loads / if it fails.
   *
   * Resolved, not `agent.egressPolicy`: that column is nullable and null means
   * "inherit the blueprint", so it is wrong for exactly the agents whose
   * posture is least obvious.
   */
  egress: EffectiveEgress | null;
  /** A lifecycle call is in flight; the action buttons lock. */
  busy?: boolean;
  /**
   * `viewer.canManage` — admins only. Without it the lifecycle buttons are not
   * rendered at all: every one of them would come back 403.
   */
  canManage?: boolean;
  onStart: () => void;
  onRestart: () => void;
  onStop: () => void;
  /** Start the CLI's own login flow in the terminal (admin). */
  onSignIn?: () => void;
  /** "Message @x" — opens the DM with this agent. Offered to everyone. */
  onMessage?: () => void;
}

/** `agentStatus.running` → `running`. The i18n keys are not registered yet. */
function labelOf(labelKey: string): string {
  return labelKey.split(".").pop() ?? labelKey;
}

/**
 * The row exists; nothing was ever launched.
 *
 * `POST /api/agents` writes the row at `status: "creating"` and stops there —
 * starting a container is a separate `POST /api/agents/:id/start`. So an agent
 * in `creating` with no `containerId` is not a container mid-launch, it is one
 * waiting to be started, and it will sit there for as long as nobody presses
 * the button.
 *
 * Derived from the container signals only (`status` + `containerId`);
 * `activity` says what the *process* is doing and is never folded in here —
 * a never-started agent reports `unknown` for the same reason a crashed one
 * does, so it cannot distinguish these states.
 */
export function isAwaitingStart(agent: AgentDetail): boolean {
  return agent.status === "creating" && !agent.containerId;
}

/**
 * No image is recorded for this agent, so a start is likely to fail.
 *
 * `POST /api/agents` copies `blueprint.image` onto the row at creation time,
 * so a null here means the blueprint had no built image at that moment —
 * usually a build that failed. It is a *likely* failure and not a certain one:
 * the server resolves `agent.containerImage || blueprint.image`, so a blueprint
 * built since would still start. That is why this warns and never disables the
 * button — refusing the click would strand an agent that is now startable.
 */
export function isMissingImage(agent: AgentDetail): boolean {
  return !agent.containerImage && agent.status !== "running" && agent.status !== "destroyed";
}

function MetaBlock({
  label,
  children,
  title,
  className,
}: {
  label: string;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <div className={className} title={title}>
      <div className="mb-1 text-[10px] tracking-wider text-muted-foreground uppercase">{label}</div>
      {children}
    </div>
  );
}

/** A badge with an explanation behind it, reachable by keyboard as well as hover. */
function TipBadge({
  tip,
  tone,
  children,
}: {
  tip: ReactNode;
  tone: StatusTone;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="inline-flex rounded-3xl" />}>
        <Badge variant="outline" className={toneClasses[tone].soft}>
          {children}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * An empty slot where a fact has not arrived.
 *
 * Both of the facts beside it used to be hardcoded — the header reported
 * blueprint `ui-explorer` and `allowlist · 4` for an agent that was neither —
 * so a fallback value is the exact bug this replaces. Deliberately static and
 * not a shimmer: it is "no answer yet", including when the fetch failed, and
 * an animation would promise one that is never coming. It keeps the row's
 * width so the header does not reflow when the real value lands.
 */
function MetaEmpty({ className }: { className: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-block h-3.5 rounded bg-muted", className)} />
  );
}

export function AgentHeader({
  agent,
  blueprint,
  runtimes,
  egress: effectiveEgress,
  busy = false,
  canManage = false,
  onStart,
  onRestart,
  onStop,
  onSignIn,
  onMessage,
}: AgentHeaderProps) {
  const { t } = useTranslation();
  const statusEntry = agentStatusConfig[agent.status];
  const activityEntry = agentActivityConfig[agent.activity];
  const runtime = describeRuntime(agent.sandboxRuntime, agent.runtimeUsed, runtimes);
  const egress = effectiveEgress
    ? describeEgress(effectiveEgress.mode, effectiveEgress.rules.length, effectiveEgress.enforced)
    : null;
  const budget = describeBudget(agent);
  const running = agent.status === "running";
  const dotTone: StatusTone = statusEntry.tone;
  const awaitingStart = isAwaitingStart(agent);
  const missingImage = isMissingImage(agent);
  /** Start is the only lifecycle call offered in this state, so `busy` is it. */
  const starting = busy && awaitingStart;
  /**
   * `creating` pulses because it is normally a transient state. An agent that
   * was never started is not transient, it is parked, and animating it is what
   * made "not started yet" read as "stuck mid-launch". It pulses again once a
   * start is genuinely in flight — image pulls are slow enough to need it.
   *
   * Only the animation is decided here. The tone still comes from
   * `agentStatusConfig`, which stays the one status → colour mapping.
   */
  const pulsing = starting || (statusEntry.pulse && !awaitingStart);

  return (
    <div className="flex-none border-b">
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        {/* Avatar tile + process dot. The dot is the container; the pills
            below are the agent process. They fail independently. */}
        <div className="relative flex-none">
          <div className="grid size-13 place-items-center rounded-xl border bg-muted text-lg font-bold text-primary">
            {initialsOf(agent.displayName, agent.handle)}
          </div>
          <span
            aria-hidden="true"
            title={labelOf(statusEntry.labelKey)}
            className={cn(
              "absolute -right-1 -bottom-1 size-4 rounded-full border-3 border-background",
              toneClasses[dotTone].dot,
              pulsing && "animate-pulse",
              !pulsing &&
                activityEntry.ring &&
                cn("ring-2 animate-pulse", toneClasses[dotTone].ring),
            )}
          />
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-lg font-bold">{agent.displayName}</span>
            <span className="text-sm text-muted-foreground">@{agent.handle}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusPill tone={statusEntry.tone} dot pulse={pulsing}>
              {labelOf(statusEntry.labelKey)}
            </StatusPill>
            {/* `creating` is the honest enum value and stays as it is; this
                says what it means, because on its own it reads as progress. */}
            {awaitingStart &&
              (starting ? (
                <StatusPill tone="info" dot pulse title="Launching the container.">
                  starting…
                </StatusPill>
              ) : (
                <StatusPill
                  tone="warning"
                  title="Created but never started — no container exists yet."
                >
                  not started
                </StatusPill>
              ))}
            <StatusPill tone={activityEntry.tone}>
              {labelOf(activityEntry.labelKey)}
              {agent.statusLine ? ` · ${agent.statusLine}` : ""}
            </StatusPill>
            {agent.loginMode && (
              <StatusPill tone="warning" dot pulse title={t("agentLifecycle.loginModeTip")}>
                {t("agentLifecycle.loginModeBadge")}
              </StatusPill>
            )}
            {budget.paused && (
              <StatusPill tone="warning" dot pulse title={budget.detail}>
                paused · budget
              </StatusPill>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 md:ml-2">
          <MetaBlock label="Blueprint">
            <span className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs">
                <HugeiconsIcon icon={GridViewIcon} aria-hidden="true" className="size-3" />
                {blueprint ? blueprint.name : <MetaEmpty className="w-22" />}
              </span>
              {missingImage && (
                <TipBadge
                  tone="warning"
                  tip="No image was recorded for this agent — its blueprint had not been built when the agent was created. Build it in Settings → Blueprints."
                >
                  no image
                </TipBadge>
              )}
            </span>
          </MetaBlock>

          <MetaBlock label="Sandbox">
            <TipBadge tone={runtime.tone} tip={runtime.detail}>
              {runtime.fellBack
                ? `${runtime.label} · ${runtime.requestedLabel} requested`
                : runtime.pending
                  ? `${runtime.label} · pending`
                  : runtime.label}
            </TipBadge>
          </MetaBlock>

          <MetaBlock label="Egress">
            {egress ? (
              <span className="inline-flex items-center gap-2">
                <TipBadge tone={egress.tone} tip={egress.detail}>
                  {egress.label}
                </TipBadge>
                {/* A configured allowlist that nothing applies is the network
                    twin of a silent sandbox fallback, so it gets its own badge
                    rather than living only in the tooltip above. */}
                {egress.unenforced && (
                  <TipBadge
                    tone="warning"
                    tip="Egress enforcement is off for this instance — no proxy is applied, so this agent can reach any host regardless of the policy above."
                  >
                    not enforced
                  </TipBadge>
                )}
              </span>
            ) : (
              <MetaEmpty className="w-18" />
            )}
          </MetaBlock>

          <MetaBlock label="Budget" className="min-w-42" title={budget.detail}>
            <BudgetMeter agent={agent} />
          </MetaBlock>
        </div>

        {(canManage || onMessage) && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {onMessage && agent.status !== "destroyed" && (
              <Button variant="outline" size="sm" onClick={onMessage}>
                <HugeiconsIcon icon={BubbleChatIcon} aria-hidden="true" data-icon="inline-start" />
                {t("dm.message")}
              </Button>
            )}
            {canManage && (
              <>
                {running ? (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} onClick={onRestart}>
                      <HugeiconsIcon
                        icon={RotateClockwiseIcon}
                        aria-hidden="true"
                        data-icon="inline-start"
                      />
                      Restart
                    </Button>
                    <Button variant="destructive" size="sm" disabled={busy} onClick={onStop}>
                      <HugeiconsIcon icon={StopIcon} aria-hidden="true" data-icon="inline-start" />
                      Stop
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    disabled={busy || agent.status === "destroyed"}
                    onClick={onStart}
                  >
                    {busy ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <HugeiconsIcon icon={PlayIcon} aria-hidden="true" data-icon="inline-start" />
                    )}
                    Start
                  </Button>
                )}
                {onSignIn && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="outline"
                          size="icon-sm"
                          disabled={busy || agent.status === "destroyed"}
                          aria-label={t("agentLifecycle.moreActions")}
                        />
                      }
                    >
                      <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto min-w-52">
                      <DropdownMenuItem onClick={onSignIn}>
                        <HugeiconsIcon icon={Login01Icon} aria-hidden="true" />
                        {t("agentLifecycle.signIn")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* The fallback is the one thing on this page that must not be a
          tooltip. Believing you have a syscall boundary you do not have is
          exactly the failure this banner exists to prevent. */}
      {runtime.fellBack && (
        <Alert variant="destructive" role="status" className="mx-5 mb-3.5 w-auto">
          <HugeiconsIcon icon={ShieldAlertIcon} aria-hidden="true" />
          <AlertDescription>
            <strong>Sandbox fallback.</strong> {runtime.detail}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/**
 * Spend against today's cap.
 *
 * Uncapped is shown as a plain figure with no track — a full-width empty bar
 * would read as "0% of something", which is precisely the wrong impression
 * when there is no cap to be 0% of.
 */
function BudgetMeter({ agent }: { agent: AgentDetail }) {
  const budget = describeBudget(agent);

  if (!budget.capped) {
    return (
      <div>
        <span className="text-xs">{formatCents(budget.spentCents)}</span>
        <div className="mt-1 text-[10px] text-muted-foreground">uncapped</div>
      </div>
    );
  }

  return (
    <div
      role="meter"
      aria-valuenow={Math.round(budget.fillPct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Daily budget: ${budget.amountLabel}`}
    >
      <div className="mb-1 text-[10px] text-muted-foreground">{budget.amountLabel}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        {/* The fill is data, so its width is the one inline style here. */}
        <div
          className={cn("h-full rounded-full transition-[width]", toneClasses[budget.tone].dot)}
          style={{ width: `${budget.fillPct}%` }}
        />
      </div>
      <div
        className={cn(
          "mt-1 text-[10px]",
          budget.paused ? toneClasses.warning.text : "text-muted-foreground",
        )}
      >
        {budget.paused ? "paused · cap reached" : "resets daily · 00:00 UTC"}
      </div>
    </div>
  );
}

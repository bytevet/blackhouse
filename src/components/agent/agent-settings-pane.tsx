import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { EgressPolicy } from "@/db/schema";
import type { AgentBlueprint, AgentDetail, EffectiveEgress } from "./agent-data";
import { describeBudget, describeEgress, describeResourceCaps, formatCents } from "./agent-facts";

/**
 * Per-agent configuration.
 *
 * Deliberately *not* wired to a save endpoint: `server/api/agents.ts` exposes
 * create, start, stop, inject and destroy — there is no `PATCH /api/agents/:id`
 * — and inventing one here would produce a form that appears to work and
 * silently discards every edit. The controls are live and local, the save
 * button states plainly what is missing, and the fields that already have a
 * real source (repo, branch, budget, egress policy, prompt override) are
 * pre-filled from the agent row so the shape is right the day the route lands.
 */
export interface AgentSettingsPaneProps {
  agent: AgentDetail;
  /** `GET /api/agents/:id/blueprint`, or null while it loads / if it fails. */
  blueprint: AgentBlueprint | null;
  /**
   * The **resolved** egress policy, or null while it loads / if it fails.
   *
   * The Select below is a local, unsaved control; this is what the agent
   * actually gets. They are shown together, and said to differ when they do.
   */
  egress: EffectiveEgress | null;
  compact?: boolean;
  /** Absent for non-admins, and the destroy section with it. */
  onDestroy?: () => void;
}

const EGRESS_OPTIONS: ReadonlyArray<{ value: EgressPolicy; label: string }> = [
  { value: "none", label: "none · no outbound network" },
  { value: "allowlist", label: "allowlist · proxied, allowed hosts only" },
  { value: "open", label: "open · unrestricted internet" },
];

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {subtitle && <CardDescription>{subtitle}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function AgentSettingsPane({
  agent,
  blueprint,
  egress: effectiveEgress,
  compact = false,
  onDestroy,
}: AgentSettingsPaneProps) {
  const [systemPrompt, setSystemPrompt] = useState(agent.systemPromptOverride ?? "");
  const [repoUrl, setRepoUrl] = useState(agent.gitRepoUrl ?? "");
  const [branch, setBranch] = useState(agent.gitBranch ?? "main");
  const [egressPolicy, setEgressPolicy] = useState<EgressPolicy>(agent.egressPolicy ?? "allowlist");
  const [budgetDollars, setBudgetDollars] = useState(
    agent.dailyBudgetCents == null ? "" : (agent.dailyBudgetCents / 100).toFixed(2),
  );

  // The badge and the host list describe the **resolved** policy, never the
  // local Select: nothing on this tab saves, so rendering the selection as if
  // it were in force is the same class of lie as the four hardcoded hosts this
  // replaces. The divergence is stated below instead.
  const egress = effectiveEgress
    ? describeEgress(effectiveEgress.mode, effectiveEgress.rules.length, effectiveEgress.enforced)
    : null;
  const caps = blueprint ? describeResourceCaps(blueprint) : null;
  const budget = describeBudget(agent);

  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto", compact ? "p-4" : "p-5")}>
      <div className="flex max-w-3xl flex-col gap-4">
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertDescription>
            Edits here are local. The harness API has no <code>PATCH /api/agents/:id</code> yet, so
            nothing on this tab is persisted.
          </AlertDescription>
        </Alert>

        {/*
          Three layers, and only two of them are editable here. The subtitle
          says so because the old one ("appended to the blueprint's base
          prompt") described neither: this field REPLACES the blueprint's
          prompt, and both sit beneath Blackhouse's own instructions, which
          `server/agents/system-prompt.ts` always prepends and no override can
          drop. Someone who believes they are appending will write half a
          prompt; someone who does not know the harness layer exists may try to
          re-explain the channels in here.
        */}
        <Section
          title="System prompt override"
          subtitle="Replaces the blueprint's prompt. Blackhouse's own instructions are always prepended."
        >
          <Textarea
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            rows={4}
            aria-label="System prompt override"
            placeholder={
              blueprint ? `Inherit ${blueprint.name}'s prompt` : "Inherit the blueprint's prompt"
            }
          />
        </Section>

        <div className={cn("grid gap-4", !compact && "lg:grid-cols-2")}>
          <Section title="Repo & branch">
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="agent-settings-repo">Repository</FieldLabel>
                <Input
                  id="agent-settings-repo"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/acme/storefront"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="agent-settings-branch">Branch</FieldLabel>
                <Input
                  id="agent-settings-branch"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                />
              </Field>
            </div>
          </Section>

          {/* An unset cap is rendered as absent, not as a default. A null
              `memory_bytes` means the container gets whatever the daemon
              allows — the opposite of the reassuring "4 GB RAM" this card
              used to print for every agent regardless of its blueprint. */}
          <Section
            title="Resources"
            subtitle="Caps come from the blueprint."
            action={<Badge variant="outline">blueprint</Badge>}
          >
            <div className="flex gap-2 text-xs text-muted-foreground">
              {caps?.cpu && <span className={readOnlyChip}>{caps.cpu}</span>}
              {caps?.memory && <span className={readOnlyChip}>{caps.memory} RAM</span>}
              {caps && !caps.cpu && !caps.memory && (
                <span className={readOnlyChip}>
                  No CPU or memory cap — this blueprint takes whatever the Docker daemon allows.
                </span>
              )}
            </div>
          </Section>
        </div>

        <Section
          title="Egress policy"
          action={
            egress ? (
              <span className="inline-flex items-center gap-1.5">
                <Badge variant="outline" className={toneClasses[egress.tone].soft}>
                  {egress.label}
                </Badge>
                {egress.unenforced && (
                  <Badge variant="outline" className={toneClasses.warning.soft}>
                    not enforced
                  </Badge>
                )}
              </span>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-3">
            <Select
              items={EGRESS_OPTIONS}
              value={egressPolicy}
              onValueChange={(next) => {
                if (next) setEgressPolicy(next as EgressPolicy);
              }}
            >
              <SelectTrigger aria-label="Egress policy" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EGRESS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {egress && <p className="text-xs text-muted-foreground">{egress.detail}</p>}
            {effectiveEgress && egressPolicy !== effectiveEgress.mode && (
              <p className={cn("text-xs", toneClasses.warning.text)}>
                The badge is what this agent is on right now; the selection above is not applied and
                will not be until there is a PATCH route.
              </p>
            )}
            {effectiveEgress?.mode === "allowlist" && (
              <div className="flex flex-wrap gap-2">
                {effectiveEgress.rules.map((host) => (
                  <Badge key={host} variant="outline" className="text-muted-foreground">
                    {host}
                  </Badge>
                ))}
                {/* Zero rules is a legitimate, maximally restrictive policy —
                    deny everything outbound — and not a failed load, so it
                    says so rather than rendering an empty row. */}
                {effectiveEgress.rules.length === 0 && (
                  <span className="text-xs text-muted-foreground">
                    No hosts allowed. Everything outbound is denied except the harness itself.
                  </span>
                )}
              </div>
            )}
          </div>
        </Section>

        <Section
          title="Daily budget cap"
          subtitle={`Hitting the cap pauses @${agent.handle}: the container and the terminal session stay up and attachable, and new runs are refused until the window resets. It is not a stop.`}
        >
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="agent-settings-budget">Cap</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>$</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput
                  id="agent-settings-budget"
                  type="number"
                  value={budgetDollars}
                  onChange={(e) => setBudgetDollars(e.target.value)}
                  placeholder="uncapped"
                  min={0}
                  step={1}
                />
              </InputGroup>
              <FieldDescription>
                Leave empty for no cap. Resets daily at 00:00 UTC; the window rolls forward on first
                read.
              </FieldDescription>
            </Field>
            <p className="text-xs text-muted-foreground">
              Spent today: <strong>{formatCents(budget.spentCents)}</strong>
              {budget.capped ? ` of ${formatCents(budget.capCents!)}` : " · currently uncapped"}
              {budget.paused ? " · paused" : ""}
            </p>
          </div>
        </Section>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <span className="text-xs text-muted-foreground">
            Saving needs a PATCH route on the agents API.
          </span>
          <Button size="sm" disabled>
            Save changes
          </Button>
        </div>

        {onDestroy && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-3.5 rounded-2xl border px-4 py-3",
              toneClasses.danger.soft,
            )}
          >
            <div className="min-w-60 flex-1">
              <div className="text-sm font-semibold">Destroy agent</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Deletes the sandbox, its workspace and its state volume permanently. Artifacts
                already posted to channels are kept.
              </div>
            </div>
            <Button variant="destructive" size="sm" onClick={onDestroy}>
              Destroy…
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

const readOnlyChip = "flex-1 rounded-lg border bg-muted/40 px-2.5 py-2";

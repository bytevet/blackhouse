import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  BotIcon,
  BubbleChatIcon,
  Cancel01Icon,
  InformationCircleIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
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
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  addChannelMember,
  fetchChannel,
  fetchChannelMembers,
  fetchMemberCandidates,
  removeChannelMember,
  setChannelMemberRole,
  type ChannelViewer,
  type ChannelAgentMember,
  type ChannelMembers,
  type ChannelPerson,
  type MemberCandidates,
} from "./channel-api";
import { agentStatusConfig, toneClasses, type StatusTone } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { AgentStatus } from "@/db/schema";

/**
 * Who is in this channel — the people who can read it, and the agents that can
 * be mentioned in it.
 *
 * Both halves are load-bearing rather than informational. An agent that is not
 * a member cannot be mentioned here at all, and in a private channel a person
 * who is not a member cannot read the room. That is the whole reason this
 * dialog exists: before it, the roster was a number in the header and nothing
 * consulted it.
 *
 * The design's `pending` invite chip is deliberately absent. Settings → Members
 * creates accounts directly with a starting password — there is no invite state
 * to be pending in, and a chip that can never appear is a promise the product
 * does not keep.
 */

/** A row of a member card. The last row owns no border; the card's own edge is the line. */
const ROW = "flex items-center gap-3 border-b p-3 last:border-b-0";

const SECTION_LABEL = "text-xs text-muted-foreground";

/**
 * A marginal note at the end of a dense row. `strong` tints it in its tone;
 * the default is quiet, so the eye lands on the exceptions.
 */
function Chip({
  tone,
  strong = false,
  children,
}: {
  tone: StatusTone;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "flex-none uppercase",
        strong && tone !== "neutral" ? toneClasses[tone].soft : toneClasses.neutral.soft,
      )}
    >
      {children}
    </Badge>
  );
}

/**
 * A row of the add picker: the id the API wants, the string a person types, and
 * the human name beside it. Both halves are searched — someone looking for a
 * teammate remembers the name as often as the address.
 */
interface Candidate {
  value: string;
  token: string;
  label: string;
}

export function MembersDialog({
  open,
  onClose,
  channelKey,
  channelSlug,
  isPrivate = false,
  /** Bumped by the shell when a `channel.members` frame arrives. */
  revision = 0,
  viewer = null,
  currentUserId = null,
  onMessage,
}: {
  /** "Message …" on a row — opens the DM with that person or agent. */
  onMessage?: (target: { userId: string } | { agentId: string }) => void;
  open: boolean;
  onClose: () => void;
  channelKey: string;
  channelSlug: string;
  /** Private rooms must keep a person, or nobody can open them again. */
  isPrivate?: boolean;
  revision?: number;
  /**
   * The server's flags. `canManage` unlocks removing others and changing
   * roles; `canAddMembers` the add row. Null while loading: offer nothing.
   */
  viewer?: ChannelViewer | null;
  /** So a member can still remove themselves — leaving is always allowed. */
  currentUserId?: string | null;
}) {
  const { t } = useTranslation();
  const canManage = viewer?.canManage ?? false;
  const canAdd = viewer?.canAddMembers ?? false;
  /** memberId → channel role. The members endpoint carries the workspace role instead. */
  const [channelRoles, setChannelRoles] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<ChannelMembers | null>(null);
  const [candidates, setCandidates] = useState<MemberCandidates | null>(null);
  const [kind, setKind] = useState<"person" | "agent">("person");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, c, detail] = await Promise.all([
        fetchChannelMembers(channelKey),
        fetchMemberCandidates(channelKey),
        fetchChannel(channelKey),
      ]);
      setMembers(m);
      setCandidates(c);
      setChannelRoles(
        Object.fromEntries(detail.members.map((row) => [row.id, row.role ?? "member"])),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [channelKey]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load, revision]);

  // Reset the picker between openings, so a half-finished add does not reappear
  // days later against a different channel.
  useEffect(() => {
    if (!open) {
      setChoice("");
      setError(null);
    }
  }, [open]);

  /**
   * What you can type, and what it resolves to.
   *
   * `token` is the thing a person would actually write — an email, or `@handle`
   * — and it is what the suggestions offer. `value` is the id the API wants.
   */
  const options = useMemo<Candidate[]>(() => {
    if (!candidates) return [];
    return kind === "person"
      ? candidates.people.map((p) => ({ value: p.id, token: p.email, label: p.name }))
      : candidates.agents.map((a) => ({
          value: a.id,
          token: `@${a.handle}`,
          label: a.displayName,
        }));
  }, [candidates, kind]);

  const add = async () => {
    const typed = choice.trim();
    if (!typed) return;

    // Resolve what was typed against the candidate list. The list is the only
    // source of truth for who may be added, so an unmatched value is refused
    // here rather than posted for the server to reject with a validation error
    // about ids the person never saw.
    const needle = typed.toLowerCase().replace(/^@/, "");
    const match = options.find((o) => o.token.toLowerCase().replace(/^@/, "") === needle);
    if (!match) {
      setError(
        kind === "person"
          ? `No one in this workspace has the address “${typed}”. Add them in Settings → Members first.`
          : `No agent is called “${typed}”. Pick one of the suggestions, or create it first.`,
      );
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await addChannelMember(
        channelKey,
        kind === "person" ? { userId: match.value } : { agentId: match.value },
      );
      setChoice("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (memberId: string) => {
    setBusy(true);
    setError(null);
    try {
      await removeChannelMember(channelKey, memberId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (memberId: string, role: "owner" | "member") => {
    setBusy(true);
    setError(null);
    try {
      await setChannelMemberRole(channelKey, memberId, role);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Channel members</DialogTitle>
          <DialogDescription>
            Who can read #{channelSlug}, and which agents can be mentioned in it.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertTitle>That did not work</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              <AlertAction>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Dismiss"
                  onClick={() => setError(null)}
                >
                  <HugeiconsIcon icon={Cancel01Icon} />
                </Button>
              </AlertAction>
            </Alert>
          )}

          {!canAdd && viewer && (
            <p className="rounded-2xl border bg-muted/40 p-3 text-xs leading-snug text-muted-foreground">
              {t("channelManage.addMembersLocked")}
            </p>
          )}

          {canAdd && (
            <AddRow
              kind={kind}
              onKindChange={(next) => {
                setKind(next);
                setChoice("");
              }}
              options={options}
              value={choice}
              onChange={setChoice}
              onAdd={() => void add()}
              busy={busy}
            />
          )}

          {loading && !members ? (
            <div className="grid place-items-center p-7" aria-busy="true">
              <Spinner aria-label="Loading members" className="size-5" />
            </div>
          ) : (
            <>
              <Section label="People" meta={`${members?.people.length ?? 0}`}>
                {members?.people.length ? (
                  members.people.map((p) => (
                    <PersonRow
                      key={p.memberId}
                      person={p}
                      channelRole={channelRoles[p.memberId] ?? "member"}
                      isSelf={p.id === currentUserId}
                      onMessage={
                        onMessage && p.id !== currentUserId
                          ? () => onMessage({ userId: p.id })
                          : undefined
                      }
                      // Leaving is always allowed; removing someone else is the
                      // owner's or an admin's call, as the server enforces.
                      onRemove={
                        canManage || p.id === currentUserId
                          ? () => void remove(p.memberId)
                          : undefined
                      }
                      onRoleChange={
                        canManage ? (role) => void changeRole(p.memberId, role) : undefined
                      }
                      busy={busy}
                      // Removing the last person from a private channel makes it
                      // unreachable — the server refuses, and saying so before the
                      // click is better than a 409 after it.
                      blocked={
                        isPrivate && members.people.length <= 1
                          ? "A private channel needs at least one person. Add someone else first."
                          : undefined
                      }
                    />
                  ))
                ) : (
                  <EmptyRow>
                    No one has been added yet. #{channelSlug} is public, so anyone in the workspace
                    can still read it.
                  </EmptyRow>
                )}
              </Section>

              <Section label="Agents" meta="mentionable here">
                {members?.agents.length ? (
                  members.agents.map((a) => (
                    <AgentMemberRow
                      key={a.memberId}
                      agent={a}
                      onMessage={onMessage ? () => onMessage({ agentId: a.id }) : undefined}
                      onRemove={canManage ? () => void remove(a.memberId) : undefined}
                      busy={busy}
                    />
                  ))
                ) : (
                  <EmptyRow>No agents yet — nothing can be mentioned in this channel.</EmptyRow>
                )}
              </Section>
            </>
          )}

          <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-3.5 flex-none" />
            <span>
              Removing an agent stops it being mentionable here; its sandbox keeps running.
              Workspace-wide roles live in{" "}
              <Link
                to="/settings/members"
                onClick={onClose}
                className="text-foreground underline underline-offset-2"
              >
                Settings → Members
              </Link>
              .
            </span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pick a kind, pick who, add them. */
function AddRow({
  kind,
  onKindChange,
  options,
  value,
  onChange,
  onAdd,
  busy,
}: {
  kind: "person" | "agent";
  onKindChange: (next: "person" | "agent") => void;
  options: Candidate[];
  value: string;
  onChange: (next: string) => void;
  onAdd: () => void;
  busy: boolean;
}) {
  const isPerson = kind === "person";
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  /** `-1` is "nothing highlighted" — the state in which Enter still means Add. */
  const [activeIndex, setActiveIndex] = useState(-1);

  // Substring on both halves, because people search with whichever half they
  // remember: the address or the name, the handle or what the agent is called.
  const query = value.trim().toLowerCase();
  const matches = useMemo(
    () =>
      query
        ? options.filter(
            (o) => o.token.toLowerCase().includes(query) || o.label.toLowerCase().includes(query),
          )
        : options,
    [options, query],
  );
  const showList = open && matches.length > 0;
  const activeOption = activeIndex >= 0 ? matches[activeIndex] : undefined;

  // A new query invalidates the highlight — row 3 of the old list is not row 3
  // of the new one — and drops back to nothing highlighted, so Enter after
  // typing a whole address adds *that* rather than whatever was under the
  // cursor two keystrokes ago.
  useEffect(() => {
    setActiveIndex(-1);
  }, [query]);

  // Person/Agent replaces the candidate list wholesale and the parent clears
  // the box with it; a listbox left open would be offering the old one.
  useEffect(() => {
    setOpen(false);
    setActiveIndex(-1);
  }, [kind]);

  const pick = (option: Candidate) => {
    onChange(option.token);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (matches.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (!showList) {
        setOpen(true);
        setActiveIndex(step === 1 ? 0 : matches.length - 1);
        return;
      }
      setActiveIndex((i) =>
        i < 0
          ? step === 1
            ? 0
            : matches.length - 1
          : (i + step + matches.length) % matches.length,
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // Enter takes the highlighted row if there is one, and otherwise submits
      // what was typed — which is how someone who pasted a whole address gets
      // through without ever looking at the suggestions.
      if (activeOption) pick(activeOption);
      else onAdd();
      return;
    }
    if (event.key === "Escape" && showList) {
      // `preventDefault` and `stopPropagation` are load-bearing: this lives
      // inside a Dialog, where Escape is a close request. Without them,
      // dismissing the suggestions takes the whole dialog with them, and the
      // window-level Escape handlers other overlays install would fire too.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const kindIcon = isPerson ? UserGroupIcon : BotIcon;

  return (
    <div className="flex flex-col gap-2 rounded-2xl border bg-muted/40 p-3">
      <ToggleGroup
        variant="outline"
        size="sm"
        value={[kind]}
        onValueChange={(next) => {
          const picked = next[0] as "person" | "agent" | undefined;
          if (picked) onKindChange(picked);
        }}
      >
        <ToggleGroupItem value="person">Person</ToggleGroupItem>
        <ToggleGroupItem value="agent">Agent</ToggleGroupItem>
      </ToggleGroup>

      <div className="flex items-center gap-2">
        <div className="relative flex h-9 min-w-0 flex-1 items-center gap-2 rounded-4xl border border-transparent bg-input/50 px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
          <HugeiconsIcon icon={kindIcon} className="size-3.5 flex-none text-muted-foreground" />
          {/*
            The design's free-text box, with the candidate list under it rather
            than behind a browser's idea of a datalist — which offers no
            filtering worth the name, renders differently in every browser, and
            in this one simply did not show. Membership only ever resolves to
            someone already in the workspace, so the list is both the suggestion
            and the validation: what you type is matched against it on Add, and
            an unmatched value is refused rather than sent.
          */}
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            // Focus alone opens it, so this only matters for a click that
            // lands while the box is already focused and was dismissed.
            onMouseDown={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              setActiveIndex(-1);
            }}
            onKeyDown={onKeyDown}
            placeholder={isPerson ? "name@example.com" : "@handle — pick an existing agent"}
            aria-label={isPerson ? "Person to add" : "Agent to add"}
            role="combobox"
            aria-expanded={showList}
            aria-controls={showList ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              activeOption ? `${listboxId}-opt-${activeOption.value}` : undefined
            }
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {showList && (
            <SuggestionList
              id={listboxId}
              label={isPerson ? "People not in this channel" : "Agents not in this channel"}
              kind={kind}
              options={matches}
              activeIndex={activeIndex}
              onPick={pick}
              onHover={setActiveIndex}
            />
          )}
        </div>
        <Button onClick={onAdd} disabled={!value.trim() || busy}>
          {busy && <Spinner />}
          Add
        </Button>
      </div>

      <div className="text-xs leading-snug text-muted-foreground">
        {isPerson
          ? "Workspace members only. Not in the workspace yet? Add them in Settings → Members first."
          : "Adding an agent lets anyone here @mention it. It keeps its own sandbox and budget."}
      </div>
    </div>
  );
}

/**
 * The candidate listbox.
 *
 * Deliberately **not** `MentionAutocomplete` itself, which is the same control
 * for the composer: every row there is an agent and renders as one — avatar
 * with the process dot, activity pill, status line — and half of this list is
 * people. What is shared is the pattern, and the pattern is the part that
 * matters: the input keeps focus and points at this listbox with
 * `aria-activedescendant`, which is the ARIA combobox shape, so the keyboard
 * behaviour comes out right rather than being faked. The surface treatment is
 * copied on purpose — two dropdowns in one product that do not look alike read
 * as two different mechanisms.
 *
 * `mousedown` rather than `click`, for the same reason as there: the input must
 * not lose focus before the pick is applied, or `onBlur` closes the list out
 * from under the click.
 */
function SuggestionList({
  id,
  label,
  kind,
  options,
  activeIndex,
  onPick,
  onHover,
}: {
  /** Shared with the input's `aria-controls`. */
  id: string;
  /** Names the listbox, and captions it — the same sentence does both jobs. */
  label: string;
  kind: "person" | "agent";
  options: Candidate[];
  activeIndex: number;
  onPick: (option: Candidate) => void;
  onHover: (index: number) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);

  // Keep the active row in view when the keyboard is driving.
  useEffect(() => {
    if (activeIndex < 0) return;
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div className="absolute top-[calc(100%+6px)] right-0 left-0 z-10 overflow-hidden rounded-2xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10">
      <div className="border-b px-3 py-2 text-xs text-muted-foreground">{label}</div>
      <ul
        ref={listRef}
        id={id}
        role="listbox"
        aria-label={label}
        className="max-h-55 overflow-y-auto p-1"
      >
        {options.map((option, index) => {
          const active = index === activeIndex;
          return (
            <li
              key={option.value}
              id={`${id}-opt-${option.value}`}
              role="option"
              aria-selected={active}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(option);
              }}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2",
                active && "bg-muted",
              )}
            >
              <HugeiconsIcon
                icon={kind === "person" ? UserGroupIcon : BotIcon}
                aria-hidden
                className="size-3.5 flex-none text-muted-foreground"
              />
              {/* The token leads, because the token is what lands in the box. */}
              <span className="truncate text-sm font-semibold">{option.token}</span>
              <span className="ml-auto max-w-35 flex-none truncate text-xs text-muted-foreground">
                {option.label}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Section({
  label,
  meta,
  children,
}: {
  label: string;
  meta: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <span className={cn(SECTION_LABEL, "uppercase")}>{label}</span>
        <span className={SECTION_LABEL}>{meta}</span>
      </div>
      <div className="overflow-hidden rounded-2xl border">{children}</div>
    </div>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return <div className={cn(ROW, "text-xs text-muted-foreground")}>{children}</div>;
}

function RemoveButton({
  onClick,
  label,
  busy,
  blocked,
}: {
  onClick: () => void;
  label: string;
  busy: boolean;
  blocked?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      onClick={onClick}
      disabled={busy || Boolean(blocked)}
      aria-label={label}
      title={blocked ?? label}
      className="text-muted-foreground"
    >
      <HugeiconsIcon icon={Cancel01Icon} />
    </Button>
  );
}

/** "Message …" on a member row. */
function MessageButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="text-muted-foreground"
    >
      <HugeiconsIcon icon={BubbleChatIcon} />
    </Button>
  );
}

function PersonRow({
  person,
  channelRole,
  isSelf,
  onMessage,
  onRemove,
  onRoleChange,
  busy,
  blocked,
}: {
  person: ChannelPerson;
  /** `owner` or `member` in this channel — distinct from the workspace role. */
  channelRole: string;
  isSelf: boolean;
  onMessage?: () => void;
  /** Absent when this viewer may not remove this person. */
  onRemove?: () => void;
  /** Absent unless the viewer manages the channel. */
  onRoleChange?: (role: "owner" | "member") => void;
  busy: boolean;
  /** Why this one cannot be removed, if it cannot. */
  blocked?: string;
}) {
  const { t } = useTranslation();
  const isOwner = channelRole === "owner";
  const initials = person.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  const tone = person.role === "admin" ? "warning" : "info";

  return (
    <div className={ROW}>
      <span
        aria-hidden
        className={cn(
          "grid size-8 flex-none place-items-center rounded-full border text-xs font-bold",
          toneClasses[tone].soft,
        )}
      >
        {initials}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-semibold">{person.name}</div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">{person.email}</div>
      </div>
      {/* `strong` only for a role that carries authority; an ordinary member
          gets the quiet variant, so the eye lands on the exceptions. */}
      {person.role === "admin" && (
        <Chip tone="warning" strong>
          {t("channelManage.workspaceAdmin")}
        </Chip>
      )}
      {onRoleChange ? (
        <Button
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => onRoleChange(isOwner ? "member" : "owner")}
          aria-pressed={isOwner}
          title={isOwner ? t("channelManage.revokeOwner") : t("channelManage.makeOwner")}
          className={cn("flex-none uppercase", isOwner && toneClasses.info.soft)}
        >
          {isOwner ? t("channelManage.roleOwner") : t("channelManage.roleMember")}
        </Button>
      ) : (
        <Chip tone="info" strong={isOwner}>
          {isOwner ? t("channelManage.roleOwner") : t("channelManage.roleMember")}
        </Chip>
      )}
      {onMessage && (
        <MessageButton label={t("dm.messageName", { name: person.name })} onClick={onMessage} />
      )}
      {onRemove && (
        <RemoveButton
          onClick={onRemove}
          label={isSelf ? t("channelManage.leave") : `Remove ${person.name}`}
          busy={busy}
          blocked={blocked}
        />
      )}
    </div>
  );
}

function AgentMemberRow({
  agent,
  onMessage,
  onRemove,
  busy,
}: {
  agent: ChannelAgentMember;
  onMessage?: () => void;
  /** Absent unless the viewer manages the channel. */
  onRemove?: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const initials = agent.handle.slice(0, 2).toUpperCase();
  // The process dot is the container; the pill beside the handle is the
  // process inside it. `src/lib/agent-status.ts` owns that mapping.
  const statusEntry = agentStatusConfig[agent.status as AgentStatus];

  return (
    <div className={ROW}>
      <span className="relative flex-none">
        <span
          aria-hidden
          className="grid size-8 place-items-center rounded-lg border border-primary bg-muted text-xs font-bold text-primary"
        >
          {initials}
        </span>
        <span
          aria-hidden
          title={`${agent.status} container`}
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-popover",
            toneClasses[statusEntry?.tone ?? "neutral"].dot,
          )}
        />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold">@{agent.handle}</div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {agent.statusLine ?? agent.status}
        </div>
      </div>
      {/* Activity, in the row's own chip rather than the rail's pill: this is a
          dense list and the pill is built for a roster row twice this height. */}
      <Chip
        tone={agent.activity === "busy" ? "info" : "neutral"}
        strong={agent.activity === "busy"}
      >
        {agent.activity}
      </Chip>
      {onMessage && (
        <MessageButton
          label={t("dm.messageHandle", { handle: agent.handle })}
          onClick={onMessage}
        />
      )}
      {onRemove && (
        <RemoveButton onClick={onRemove} label={`Remove @${agent.handle}`} busy={busy} />
      )}
    </div>
  );
}

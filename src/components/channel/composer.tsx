import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { applyMention, findMentionQuery } from "./mentions";
import {
  MentionAutocomplete,
  type MentionOption,
  type MentionPerson,
} from "./mention-autocomplete";
import type { AgentView, DeliveryMode } from "./types";

const MODE_ITEMS = [
  { value: "queue" as const, label: "Queue" },
  { value: "interrupt" as const, label: "Interrupt" },
];

/**
 * The composer: text, delivery mode, and the consequence of that mode.
 *
 * The hint next to the mode toggle is the load-bearing part. Interrupt
 * does something violent — it sends ESC to a live TUI mid-task and pastes over
 * whatever the agent was doing — and a two-way toggle alone makes that look
 * like a preference. So the hint **restyles to the danger tone** the moment
 * Interrupt is selected, and states the consequence in words. It has to be
 * legible without hovering anything: nobody hovers before hitting Enter.
 */
export function Composer({
  channelSlug,
  agents,
  people = [],
  placeholder,
  label,
  showMode = true,
  value,
  onChange,
  mode,
  onModeChange,
  onSend,
  disabled = false,
}: {
  /** Archived rooms are read-only; the server would refuse the post with a 409. */
  disabled?: boolean;
  channelSlug: string;
  /** Roster of the channel — what the mention listbox offers. */
  agents: AgentView[];
  /** People who can read this room — `@username` notifies them. */
  people?: MentionPerson[];
  /** Overrides the default `Message #slug — …` placeholder (DMs). */
  placeholder?: string;
  /** Overrides the textarea's accessible name, `Message #slug` by default. */
  label?: string;
  /** The delivery mode only means something where an agent can receive the message. */
  showMode?: boolean;
  value: string;
  onChange: (value: string) => void;
  mode: DeliveryMode;
  onModeChange: (mode: DeliveryMode) => void;
  onSend: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listboxId = useId();
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  /** Escape dismisses the listbox without clearing the half-typed handle. */
  const [dismissed, setDismissed] = useState(false);

  const { t } = useTranslation();
  const query = dismissed ? null : findMentionQuery(value, caret);
  const matches: MentionOption[] = query
    ? [
        ...agents
          .filter(
            (agent) =>
              agent.handle.toLowerCase().startsWith(query.query) ||
              agent.displayName.toLowerCase().startsWith(query.query),
          )
          .map((agent) => ({
            kind: "agent" as const,
            id: agent.id,
            handle: agent.handle,
            agent,
          })),
        ...people
          .filter(
            (person) =>
              person.username.toLowerCase().startsWith(query.query) ||
              person.name
                .toLowerCase()
                .split(/\s+/)
                .some((word) => word.startsWith(query.query)),
          )
          .map((person) => ({
            kind: "person" as const,
            id: person.id,
            handle: person.username,
            person,
          })),
      ]
    : [];
  const open = Boolean(query) && matches.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query?.query, query?.start]);

  // Grow with the content, up to a ceiling — the transcript is what matters.
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 160)}px`;
  }, [value]);

  const pick = (option: MentionOption) => {
    const next = applyMention(value, caret, option.handle);
    onChange(next);
    setDismissed(false);
    // Caret lands after the inserted "@handle ".
    const at = (query?.start ?? 0) + option.handle.length + 2;
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((i) => (i + 1) % matches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((i) => (i - 1 + matches.length) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(matches[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (value.trim()) onSend();
    }
  };

  const interrupt = mode === "interrupt";

  return (
    <div className="shrink-0 border-t bg-background px-3 pt-3 pb-4 sm:px-6">
      <div className="relative mx-auto max-w-[820px]">
        {open && (
          <MentionAutocomplete
            id={listboxId}
            options={matches}
            heading={people.length > 0 ? t("composer.mentionHeading") : t("composer.mentionAgents")}
            activeIndex={activeIndex}
            onPick={pick}
            onHover={setActiveIndex}
            onClose={() => setDismissed(true)}
          />
        )}

        <div className="overflow-hidden rounded-2xl border border-input bg-card focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
          <textarea
            ref={textareaRef}
            value={value}
            rows={1}
            disabled={disabled}
            placeholder={
              disabled
                ? `#${channelSlug} is archived — read-only`
                : (placeholder ?? `Message #${channelSlug} — type @ to mention an agent`)
            }
            aria-label={label ?? `Message #${channelSlug}`}
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            aria-activedescendant={
              open && matches[activeIndex]
                ? `${listboxId}-opt-${matches[activeIndex].kind}-${matches[activeIndex].id}`
                : undefined
            }
            aria-autocomplete="list"
            onChange={(event) => {
              onChange(event.target.value);
              setCaret(event.target.selectionStart ?? event.target.value.length);
              setDismissed(false);
            }}
            onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
            onClick={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
            onKeyDown={handleKeyDown}
            className="block max-h-40 min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm leading-normal text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />

          <div className="flex flex-wrap items-center gap-2.5 px-3 pt-2 pb-2.5">
            {showMode && <ModeToggle value={mode} onChange={onModeChange} />}

            {showMode && (
              <span
                // The consequence, not the setting. Danger tone when it bites.
                className={cn(
                  "inline-flex items-center gap-1.5 text-xs transition-colors",
                  interrupt ? toneClasses.danger.text : "text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    interrupt ? toneClasses.danger.dot : toneClasses.neutral.dot,
                  )}
                />
                {interrupt
                  ? "Stops the agent mid-task and runs this now"
                  : "Delivers when the agent is idle"}
              </span>
            )}

            <div className="ml-auto flex items-center gap-2">
              <span className="hidden text-xs text-muted-foreground sm:inline">⏎ to send</span>
              <Button
                size="sm"
                disabled={disabled || !value.trim()}
                onClick={() => !disabled && value.trim() && onSend()}
              >
                Send
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Queue / Interrupt as a real radio group: one choice, arrow keys move it, and
 * assistive tech hears "radio, checked" rather than two unrelated buttons.
 */
function ModeToggle({
  value,
  onChange,
}: {
  value: DeliveryMode;
  onChange: (mode: DeliveryMode) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + MODE_ITEMS.length) % MODE_ITEMS.length;
    onChange(MODE_ITEMS[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Delivery mode"
      className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
    >
      {MODE_ITEMS.map((item, index) => {
        const checked = item.value === value;
        return (
          <Button
            key={item.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            size="xs"
            variant={checked ? "outline" : "ghost"}
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.label}
          </Button>
        );
      })}
    </div>
  );
}

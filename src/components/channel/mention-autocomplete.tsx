import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { ActivityPill } from "./activity-pill";
import { AgentAvatar, UserAvatar } from "./agent-avatar";
import type { AgentView } from "./types";

/** A person the composer can name: `@username` notifies them. */
export interface MentionPerson {
  id: string;
  name: string;
  username: string;
}

/** One row of the listbox — an agent (starts a run) or a person (notifies). */
export type MentionOption =
  | { kind: "agent"; id: string; handle: string; agent: AgentView }
  | { kind: "person"; id: string; handle: string; person: MentionPerson };

/**
 * The `@mention` listbox.
 *
 * Deliberately **not** a `Select`: a form control cannot back an inline text
 * trigger. The real trigger is a regex over the composer's text, the caret
 * stays in the textarea the whole time, and this is a listbox the textarea
 * points at with `aria-activedescendant` — which is also the ARIA combobox
 * pattern, so the keyboard behaviour comes out right rather than being faked.
 *
 * Every row carries **live status**: the process dot on the avatar, the
 * activity pill, and the agent's status line. Seeing that `@backend` is busy
 * running tests *before* you send is the difference between choosing Queue
 * deliberately and being surprised four minutes later.
 */
export function MentionAutocomplete({
  id,
  options,
  heading,
  activeIndex,
  onPick,
  onHover,
  onClose,
}: {
  /** Shared with the textarea's `aria-controls`. */
  id: string;
  options: MentionOption[];
  /** The listbox's caption. */
  heading: string;
  activeIndex: number;
  onPick: (option: MentionOption) => void;
  onHover: (index: number) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Keep the active row in view when the keyboard is driving.
  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  if (options.length === 0) return null;

  return (
    <div className="absolute bottom-full left-0 z-10 mb-2 w-[min(340px,100%)] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-md">
      <div className="border-b px-3 py-2 text-[10.5px] tracking-wide text-muted-foreground uppercase">
        {heading}
      </div>
      <ul
        ref={listRef}
        id={id}
        role="listbox"
        aria-label={heading}
        className="max-h-64 overflow-y-auto"
      >
        {options.map((option, index) => {
          const active = index === activeIndex;
          return (
            <li
              key={`${option.kind}:${option.id}`}
              id={`${id}-opt-${option.kind}-${option.id}`}
              role="option"
              aria-selected={active}
              onMouseEnter={() => onHover(index)}
              // `mousedown` rather than `click`: the textarea must not lose
              // focus before the pick is applied, or the caret jumps.
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(option);
              }}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 px-3 py-2",
                active && "bg-muted",
              )}
            >
              {option.kind === "agent" ? (
                <>
                  <AgentAvatar agent={option.agent} size={26} surface="ring-popover" />
                  <span className="shrink-0 text-sm font-semibold">@{option.handle}</span>
                  <ActivityPill activity={option.agent.activity} size="sm" />
                  <span className="ml-auto max-w-32 truncate text-xs text-muted-foreground">
                    {option.agent.statusLine ?? option.agent.status}
                  </span>
                </>
              ) : (
                <>
                  <UserAvatar name={option.person.name} size={26} />
                  <span className="shrink-0 text-sm font-semibold">@{option.handle}</span>
                  <span className="ml-auto max-w-40 truncate text-xs text-muted-foreground">
                    {option.person.name}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

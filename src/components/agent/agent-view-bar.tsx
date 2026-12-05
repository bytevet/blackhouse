import { HugeiconsIcon } from "@hugeicons/react";
import { PinIcon } from "@hugeicons/core-free-icons";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** The five views. `terminal` is the marquee one and always the left pane. */
export const AGENT_TABS = ["terminal", "ide", "browser", "artifacts", "settings"] as const;
export type AgentTab = (typeof AGENT_TABS)[number];
/** What the right-hand pane can show. Terminal is excluded — it is the left pane. */
export type SecondaryTab = Exclude<AgentTab, "terminal">;

const TAB_LABELS: Record<AgentTab, string> = {
  terminal: "Terminal",
  ide: "IDE",
  browser: "Browser",
  artifacts: "Artifacts",
  settings: "Settings",
};

export interface AgentViewBarProps {
  tab: AgentTab;
  rightTab: SecondaryTab;
  split: boolean;
  /** False when the viewport is too narrow to make two panes usable. */
  splitAvailable: boolean;
  onTabChange: (tab: AgentTab) => void;
  onRightTabChange: (tab: SecondaryTab) => void;
  onSplitChange: (split: boolean) => void;
}

/**
 * Tab strip plus the split toggle.
 *
 * One strip serves both modes, as in the prototype. Single-pane, it selects
 * the whole view. Split, the terminal is pinned to the left pane — its tab
 * goes inert and picks up a pin glyph — and the same strip now selects what
 * the *right* pane shows. Two strips would have been more literal and worse:
 * the user's mental model is "which view am I looking at", and that question
 * has exactly one answer in either mode.
 */
export function AgentViewBar({
  tab,
  rightTab,
  split,
  splitAvailable,
  onTabChange,
  onRightTabChange,
  onSplitChange,
}: AgentViewBarProps) {
  const value: AgentTab = split ? rightTab : tab;

  function handleChange(next: AgentTab) {
    if (!split) {
      onTabChange(next);
      return;
    }
    // The terminal item is disabled in split mode, but guard anyway: a
    // keyboard roving-focus implementation could still emit it.
    if (next === "terminal") return;
    onRightTabChange(next);
  }

  return (
    <div className="flex flex-none items-center gap-4 border-b px-5 py-1.5">
      <Tabs
        value={value}
        onValueChange={(next) => handleChange(next as AgentTab)}
        className="min-w-0 flex-1 overflow-x-auto"
      >
        <TabsList aria-label={split ? "Right pane view" : "Agent view"}>
          {AGENT_TABS.map((item) => {
            const pinned = item === "terminal" && split;
            return (
              <TabsTrigger
                key={item}
                value={item}
                disabled={pinned}
                aria-controls="agent-view-panel"
              >
                {pinned && <HugeiconsIcon icon={PinIcon} aria-hidden="true" className="size-3" />}
                {TAB_LABELS[item]}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>
      {splitAvailable && (
        <Tooltip>
          <TooltipTrigger
            render={<label className="flex cursor-pointer items-center gap-2 text-sm" />}
          >
            <Switch size="sm" checked={split} onCheckedChange={onSplitChange} aria-label="Split" />
            Split
          </TooltipTrigger>
          <TooltipContent>
            {split
              ? "Collapse back to a single pane"
              : "Terminal on the left, a second view on the right"}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Spinner } from "@/components/ui/spinner";
import { ActivityPill } from "@/components/channel/activity-pill";
import { AgentAvatar, UserAvatar } from "@/components/channel/agent-avatar";
import { fetchDmCandidates, type DmCandidates } from "@/components/channel/channel-api";
import type { AgentView } from "@/components/channel/types";
import { useWorkspace } from "./workspace-context";

/**
 * "New message": pick a person or an agent, land in the DM.
 *
 * Agents are listed with their live state because a DM with one is a prompt
 * into its terminal — you want to see that it is stopped before you write to it.
 * The roster's copy wins over the candidate row so the dot stays live.
 */
export function DmPickerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const workspace = useWorkspace();
  const [candidates, setCandidates] = useState<DmCandidates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const controller = new AbortController();
    fetchDmCandidates(controller.signal)
      .then(setCandidates)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [open]);

  const pick = async (target: { userId: string } | { agentId: string }) => {
    if (busy) return;
    setBusy(true);
    await workspace.openDm(target);
    setBusy(false);
    onClose();
  };

  const rosterById = new Map(workspace.agents.map((a) => [a.id, a]));

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("dm.pickerTitle")}
      description={t("dm.pickerDescription")}
      className="sm:max-w-md"
    >
      <Command>
        <CommandInput placeholder={t("dm.pickerPlaceholder")} />
        <CommandList className="max-h-[min(60vh,24rem)]">
          {error ? (
            <p role="alert" className="py-6 text-center text-xs text-destructive">
              {error}
            </p>
          ) : !candidates ? (
            <div className="grid place-items-center py-6">
              <Spinner aria-label={t("common.loading")} />
            </div>
          ) : (
            <>
              <CommandEmpty>{t("dm.pickerEmpty")}</CommandEmpty>
              {candidates.people.length > 0 && (
                <CommandGroup heading={t("dm.people")}>
                  {candidates.people.map((person) => (
                    <CommandItem
                      key={person.id}
                      value={`person:${person.id}`}
                      keywords={[person.name, person.username ?? ""]}
                      disabled={busy}
                      onSelect={() => void pick({ userId: person.id })}
                    >
                      <UserAvatar name={person.name} size={24} />
                      <span className="min-w-0 truncate">{person.name}</span>
                      {person.username && (
                        <span className="truncate text-xs text-muted-foreground">
                          @{person.username}
                        </span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {candidates.agents.length > 0 && (
                <CommandGroup heading={t("dm.agents")}>
                  {candidates.agents.map((row) => {
                    const agent: AgentView = rosterById.get(row.id) ?? {
                      id: row.id,
                      handle: row.handle,
                      displayName: row.displayName,
                      status: row.status as AgentView["status"],
                      activity: row.activity as AgentView["activity"],
                      statusLine: null,
                    };
                    return (
                      <CommandItem
                        key={row.id}
                        value={`agent:${row.id}`}
                        keywords={[row.handle, row.displayName]}
                        disabled={busy}
                        onSelect={() => void pick({ agentId: row.id })}
                      >
                        <AgentAvatar agent={agent} size={24} surface="ring-popover" />
                        <span className="min-w-0 truncate">@{agent.handle}</span>
                        <ActivityPill activity={agent.activity} size="sm" />
                        <span className="ml-auto truncate text-xs text-muted-foreground">
                          {agent.status}
                        </span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

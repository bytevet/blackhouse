import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentStatus } from "@/db/schema";

interface IdeViewerProps {
  agentId: string;
  status: AgentStatus;
}

export function IdeViewer({ agentId, status }: IdeViewerProps) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);

  if (status !== "running") {
    return (
      <div className="grid h-full place-items-center bg-muted/40 p-6">
        <p className="text-center text-xs text-muted-foreground">
          {t("ide.notRunning", { status })}
        </p>
      </div>
    );
  }

  return (
    <div className="relative size-full">
      {!loaded && (
        <div aria-busy="true" className="absolute inset-0 grid place-items-center bg-muted/40">
          <Skeleton className="h-3/5 w-[70%]" />
        </div>
      )}
      <iframe
        src={`/api/agents/${agentId}/ide/`}
        title="Embedded IDE"
        className="block size-full border-0"
        allow="clipboard-read; clipboard-write"
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}

import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { LockIcon } from "@hugeicons/core-free-icons";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * In place of a terminal, browser or IDE the viewer may not open.
 *
 * The server refuses the socket with a 403 before it opens, which a browser
 * reports as nothing more than an immediate close — so trying anyway would
 * look like a broken agent. `viewer.canAttach` says in advance, and this says
 * why and what to do about it.
 */
export function NoAgentAccess({ handle }: { handle: string }) {
  const { t } = useTranslation();
  return (
    <Empty className="h-full" data-testid="agent-no-access">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={LockIcon} />
        </EmptyMedia>
        <EmptyTitle>{t("agentAccess.title")}</EmptyTitle>
        <EmptyDescription>{t("agentAccess.body", { handle })}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * Agents are workspace-shared. A DM with one reads like a private
 * conversation, and it is not: the prompt lands in a terminal anyone who can
 * reach the agent can attach to. Said once, plainly, above the transcript.
 */
export function SharedAgentNotice({ handle, className }: { handle: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <Alert role="note" className={className ?? "mx-3 mt-2 w-auto shrink-0 sm:mx-6"}>
      <HugeiconsIcon icon={InformationCircleIcon} />
      <AlertDescription>{t("dm.sharedNotice", { handle })}</AlertDescription>
    </Alert>
  );
}

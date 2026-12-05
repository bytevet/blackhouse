import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Delete02Icon, SourceCodeIcon, ViewIcon } from "@hugeicons/core-free-icons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { timeAgo } from "@/lib/time";
import { getHighlighter } from "@/lib/shiki";

interface ResultViewerProps {
  agentId: string;
  updatedAt?: string | Date;
  onDelete?: () => void;
}

export function ResultViewer({ agentId, updatedAt, onDelete }: ResultViewerProps) {
  const { t } = useTranslation();
  const [showSource, setShowSource] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sourceHtml, setSourceHtml] = useState<string | null>(null);
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);

  const resultUrl = `/api/agents/${agentId}/results/latest`;
  const stableFallback = useRef(Date.now());
  const cacheBuster = updatedAt ? new Date(updatedAt).getTime() : stableFallback.current;

  // Invalidate cached source when result updates
  const prevUpdatedAt = useRef(cacheBuster);
  if (prevUpdatedAt.current !== cacheBuster) {
    prevUpdatedAt.current = cacheBuster;
    setSourceHtml(null);
    setHighlightedHtml(null);
  }

  useEffect(() => {
    if (!showSource) {
      setHighlightedHtml(null);
      return;
    }

    let cancelled = false;

    (async () => {
      // Fetch raw HTML if not cached
      let raw = sourceHtml;
      if (!raw) {
        setLoadingSource(true);
        try {
          const res = await fetch(resultUrl);
          raw = await res.text();
          if (!cancelled) setSourceHtml(raw);
        } catch {
          if (!cancelled) setLoadingSource(false);
          return;
        }
      }

      // Syntax highlight
      try {
        const hl = await getHighlighter();
        if (cancelled) return;
        const result = hl.codeToHtml(raw, {
          lang: "html",
          themes: { dark: "github-dark", light: "github-light" },
          defaultColor: false,
        });
        setHighlightedHtml(result);
      } catch {
        setHighlightedHtml(null);
      }
      if (!cancelled) setLoadingSource(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [showSource, resultUrl, sourceHtml]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center gap-2 border-b px-3 py-1.5">
        {updatedAt && (
          <span className="text-xs text-muted-foreground">
            {t("result.submitted", { when: timeAgo(updatedAt) })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            variant={showSource ? "default" : "secondary"}
            size="sm"
            onClick={() => setShowSource(!showSource)}
          >
            <HugeiconsIcon icon={showSource ? SourceCodeIcon : ViewIcon} data-icon="inline-start" />
            {showSource ? t("result.source") : t("result.preview")}
          </Button>
          {onDelete && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="destructive"
                    size="icon-sm"
                    aria-label={t("result.delete")}
                    onClick={() => setConfirmDelete(true)}
                  />
                }
              >
                <HugeiconsIcon icon={Delete02Icon} />
              </TooltipTrigger>
              <TooltipContent>{t("result.delete")}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {showSource ? (
        loadingSource && !highlightedHtml && !sourceHtml ? (
          <div className="grid flex-1 place-items-center">
            <Spinner aria-label={t("common.loading")} />
          </div>
        ) : highlightedHtml ? (
          <div
            className="line-numbers min-h-0 flex-1 overflow-auto"
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <pre className="m-0 min-h-0 flex-1 overflow-auto p-3 text-xs leading-relaxed text-foreground">
            {sourceHtml}
          </pre>
        )
      ) : (
        /* The artifact is agent-authored HTML: it renders in a sandboxed frame
         * on a white ground regardless of theme, since it carries no theme
         * tokens of its own and would otherwise be unreadable in dark mode.
         *
         * `allow-scripts` WITHOUT `allow-same-origin`, and the pair is the
         * whole point. Granting both together lets the framed document call
         * `parent.document`, read this origin's storage, and issue same-origin
         * requests — which is to say it is not sandboxed at all, against
         * content this project defines as untrusted and model-authored. The
         * document needs an opaque origin, and omitting `allow-same-origin` is
         * what gives it one; scripts still run. Nothing here depends on
         * same-origin: the "Source" view fetches through the parent, which a
         * frame's sandbox does not constrain. */
        <iframe
          src={`${resultUrl}?t=${cacheBuster}`}
          sandbox="allow-scripts"
          className="min-h-0 flex-1 border-0 bg-white"
          title="Agent result"
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={(open) => !open && setConfirmDelete(false)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("result.delete")}</AlertDialogTitle>
            <AlertDialogDescription>{t("result.confirmDelete")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDelete(false);
                onDelete?.();
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

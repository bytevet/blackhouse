import { useEffect, useId, useRef, useState } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  BrowserIcon,
  Download01Icon,
  File01Icon,
  FileUnknownIcon,
  Link01Icon,
  LinkSquare02Icon,
  Maximize01Icon,
  TextFontIcon,
} from "@hugeicons/core-free-icons";
import type { ArtifactKind } from "@/db/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { fileSize } from "./format";
import type { ArtifactView } from "./types";

const KIND_ICON: Record<ArtifactKind, IconSvgElement> = {
  html: BrowserIcon,
  file: File01Icon,
  link: Link01Icon,
  text: TextFontIcon,
};

/**
 * How early an off-screen card starts loading its document.
 *
 * Enough that a normal scroll never shows a blank frame, small enough that
 * opening a channel with a long artifact history does not mount every document
 * in it at once. See `HtmlPreview` for why that matters.
 */
const PREFETCH_MARGIN = "300px";

/**
 * An artifact posted into the channel — the replacement for the old result
 * pane. Header plus a live preview that **expands in place**, 150px to 300px,
 * rather than opening a modal.
 *
 * Expanding in place is the whole point: an artifact is a piece of the
 * conversation, and a modal would take you out of the conversation to look at
 * something the message you are reading is about. The full-pane escape hatch
 * stays available for when you really do want to leave.
 *
 * Two controls, not one. The header used to carry a single button that called
 * `onOpenFull()` *and* collapsed the card in the same click, so the only way to
 * open an artifact full-size was to close it at the same time. They are now
 * separate: a toggle, and a link. The link is a real `<a target="_blank">` on
 * the content route rather than a callback into a route that does not exist —
 * which is also why the CSP carries `sandbox allow-scripts` as a header and not
 * just as an iframe attribute (`server/lib/artifact-csp.ts`): opened top-level
 * in a new tab, the document still lands in an opaque origin.
 */
export function ArtifactCard({ artifact }: { artifact: ArtifactView }) {
  const [expanded, setExpanded] = useState(false);
  const previewId = useId();
  const icon = KIND_ICON[artifact.kind];
  const openHref = artifact.contentUrl ?? artifact.url;

  return (
    <div className="mt-3 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-3 py-2">
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-md border",
            toneClasses.info.soft,
          )}
        >
          <HugeiconsIcon icon={icon} className="size-3.5" />
        </span>
        <div className="min-w-30 flex-1">
          <div className="truncate text-xs font-semibold">
            {artifact.title ?? "untitled artifact"}
          </div>
          <div className="text-[10.5px] text-muted-foreground">
            artifact · {artifact.description} · {fileSize(artifact.sizeBytes)}
          </div>
        </div>
        <Badge variant="outline" className={toneClasses.info.soft}>
          preview
        </Badge>

        {openHref && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            nativeButton={false}
            render={<a href={openHref} target="_blank" rel="noopener noreferrer" />}
          >
            <HugeiconsIcon icon={LinkSquare02Icon} data-icon="inline-start" />
            open full pane
          </Button>
        )}

        <Button
          variant="ghost"
          size="xs"
          className="text-muted-foreground"
          aria-expanded={expanded}
          aria-controls={previewId}
          onClick={() => setExpanded((v) => !v)}
        >
          <HugeiconsIcon icon={Maximize01Icon} data-icon="inline-start" />
          {expanded ? "collapse" : "expand"}
        </Button>
      </div>

      {/* Expands in place, 150px to 300px. */}
      <div
        id={previewId}
        className={cn(
          "overflow-hidden transition-[height] duration-200",
          expanded ? "h-[300px]" : "h-[150px]",
        )}
      >
        <ArtifactPreview artifact={artifact} expanded={expanded} />
      </div>
    </div>
  );
}

/**
 * The preview, chosen by kind.
 *
 * Every branch renders *something* that says what it is. The state this
 * replaces was an empty gradient box, which is indistinguishable from a broken
 * render — and was in fact what every real artifact looked like.
 */
function ArtifactPreview({ artifact, expanded }: { artifact: ArtifactView; expanded: boolean }) {
  switch (artifact.kind) {
    case "html":
      return artifact.contentUrl ? (
        <HtmlPreview
          src={artifact.contentUrl}
          title={artifact.title ?? "artifact"}
          expanded={expanded}
        />
      ) : (
        <NoContent reason="This artifact has no stored body." />
      );

    case "text":
      return artifact.contentUrl ? (
        <TextPreview src={artifact.contentUrl} />
      ) : (
        <NoContent reason="This artifact has no stored body." />
      );

    case "link":
      return artifact.url ? (
        <LinkPreview url={artifact.url} />
      ) : (
        <NoContent reason="This link artifact carries no URL." />
      );

    case "file":
      return artifact.url ? (
        <FilePreview url={artifact.url} title={artifact.title} contentType={artifact.contentType} />
      ) : (
        <NoContent reason="This file artifact carries no URL." />
      );
  }
}

/**
 * Model-authored HTML, in a frame that cannot reach this page.
 *
 * `sandbox="allow-scripts"` WITHOUT `allow-same-origin`, and the pair is the
 * whole point. Granting both together lets the framed document call
 * `parent.document`, read this origin's storage and issue same-origin
 * requests — which is to say it is not sandboxed at all, against content this
 * project defines as untrusted. Omitting `allow-same-origin` is what gives the
 * document an opaque origin; scripts still run.
 *
 * White ground regardless of theme, for the reason `result-viewer.tsx` gives:
 * the document carries no theme tokens of its own, so a dark surface behind a
 * page that assumes a light one renders black-on-black.
 *
 * Mounted lazily, and this is not a micro-optimisation. Each frame is an
 * independent document executing model-authored JavaScript; a channel with
 * twenty artifact cards in its scrollback would otherwise start twenty of them
 * on open. It mounts when the card comes within `PREFETCH_MARGIN` of the
 * viewport or when the reader expands it, and — deliberately — never unmounts:
 * tearing a document down on scroll-out would discard whatever state it built
 * and re-run its scripts on the way back.
 */
function HtmlPreview({ src, title, expanded }: { src: string; title: string; expanded: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (mounted || expanded) return;
    const host = hostRef.current;
    if (!host) return;

    // No IntersectionObserver (jsdom, ancient Safari) means no signal to wait
    // for, and a blank card would be a worse answer than an eager frame.
    if (typeof IntersectionObserver === "undefined") {
      setMounted(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setMounted(true);
          observer.disconnect();
        }
      },
      { rootMargin: PREFETCH_MARGIN },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [mounted, expanded]);

  useEffect(() => {
    if (expanded) setMounted(true);
  }, [expanded]);

  return (
    <div ref={hostRef} className="h-full bg-white">
      {mounted ? (
        <iframe
          src={src}
          sandbox="allow-scripts"
          loading="lazy"
          referrerPolicy="no-referrer"
          title={title}
          className="block size-full border-0 bg-white"
        />
      ) : (
        <PreviewNote>loading preview…</PreviewNote>
      )}
    </div>
  );
}

/**
 * A `text` artifact, as text.
 *
 * Fetched and rendered into a `<pre>`; never `dangerouslySetInnerHTML`. The
 * body is agent-authored, and "it is only plain text" is exactly the assumption
 * that turns a text artifact into stored XSS the moment someone submits markup
 * through it.
 */
function TextPreview({ src }: { src: string }) {
  const [state, setState] = useState<
    { status: "loading" } | { status: "ready"; text: string } | { status: "error"; message: string }
  >({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });

    fetch(src, { credentials: "include", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.text();
      })
      .then((text) => setState({ status: "ready", text }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // Stated, not swallowed: a preview that fails silently is the bug this
        // whole card is a fix for.
        setState({ status: "error", message: err instanceof Error ? err.message : "failed" });
      });

    return () => controller.abort();
  }, [src]);

  if (state.status === "loading") return <PreviewNote>loading preview…</PreviewNote>;
  if (state.status === "error") {
    return <PreviewNote tone="danger">could not load this artifact ({state.message})</PreviewNote>;
  }

  return (
    <pre className="m-0 h-full overflow-auto px-3.5 py-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere">
      {state.text}
    </pre>
  );
}

/** Host first, then the full URL: where a link goes matters more than its path. */
function LinkPreview({ url }: { url: string }) {
  return (
    <PreviewBody>
      <div className="text-xs font-semibold">{hostOf(url)}</div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-xs text-primary underline-offset-2 outline-none wrap-anywhere hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <HugeiconsIcon icon={LinkSquare02Icon} className="size-3.5" />
        {url}
      </a>
    </PreviewBody>
  );
}

function FilePreview({
  url,
  title,
  contentType,
}: {
  url: string;
  title: string | null;
  contentType: string | null;
}) {
  return (
    <PreviewBody>
      <div className="text-xs font-semibold">{title ?? hostOf(url)}</div>
      {contentType && <div className="text-xs text-muted-foreground">{contentType}</div>}
      <a
        href={url}
        // `download` is a hint the browser ignores cross-origin, which is fine:
        // the point is that this is a file to take away, not a page to read.
        download
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-xs text-primary underline-offset-2 outline-none wrap-anywhere hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <HugeiconsIcon icon={Download01Icon} className="size-3.5" />
        download
      </a>
    </PreviewBody>
  );
}

/**
 * An artifact with nothing to show, saying so.
 *
 * The state this card is here to stop being silent about. An artifact row can
 * legitimately have no body — a `link` submitted without a URL, a row whose
 * body was never written — and the reader needs to be told that rather than
 * shown a blank rectangle they will read as a rendering failure.
 */
function NoContent({ reason }: { reason: string }) {
  return (
    <PreviewBody align="center">
      <HugeiconsIcon icon={FileUnknownIcon} className="size-5 text-muted-foreground" />
      <div className="text-xs text-muted-foreground">no content to preview</div>
      <div className="text-center text-xs text-muted-foreground">{reason}</div>
    </PreviewBody>
  );
}

function PreviewNote({ children, tone }: { children: React.ReactNode; tone?: "danger" }) {
  return (
    <PreviewBody align="center">
      <div
        className={cn(
          "text-xs",
          tone === "danger" ? toneClasses.danger.text : "text-muted-foreground",
        )}
      >
        {children}
      </div>
    </PreviewBody>
  );
}

function PreviewBody({
  children,
  align = "start",
}: {
  children: React.ReactNode;
  align?: "start" | "center";
}) {
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-2 overflow-auto bg-card px-4 py-3.5",
        align === "center" ? "items-center justify-center" : "items-start justify-start",
      )}
    >
      {children}
    </div>
  );
}

/** `URL` throws on anything that is not absolute, and `artifacts.url` is agent-written. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

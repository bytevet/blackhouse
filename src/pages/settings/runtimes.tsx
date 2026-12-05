import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  PackageIcon,
  ServerStack01Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "@hugeicons/core-free-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { SettingsHeader } from "@/layouts/settings-layout";
import { useRuntimes } from "@/hooks/use-runtimes";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";

/**
 * What this host can actually run.
 *
 * The page exists to be honest rather than reassuring. gVisor is absent on
 * macOS and on Podman, and Blackhouse falls back to `runc` silently at
 * container-create time — so an operator who never sees this screen can
 * believe they have a syscall boundary they do not have. Unavailable runtimes
 * therefore stay listed and greyed, never hidden, and the daemon's raw runtime
 * list is printed underneath so a mismatch in our own matcher is visible too.
 */
export function RuntimesPage() {
  const { t } = useTranslation();
  const { data, tiers, loading, error } = useRuntimes();
  const hostTone = data ? "success" : "danger";

  return (
    <div className="flex flex-col gap-5">
      <SettingsHeader title={t("runtimes.title")} description={t("runtimes.description")} />

      {error && (
        <Alert variant="destructive">
          <AlertTitle>{t("runtimes.detectFailed")}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading && !data ? (
        <div className="grid place-items-center p-10" aria-busy="true">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : (
        <>
          <Card size="sm" className="flex-row flex-wrap items-center gap-3 bg-muted/50 px-4">
            <span className="grid size-9 place-items-center rounded-xl border border-border bg-background text-muted-foreground">
              <HugeiconsIcon icon={ServerStack01Icon} className="size-4" />
            </span>
            <div className="min-w-0 flex-[1_1_200px]">
              <div className="text-sm font-semibold">{t("runtimes.host")}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {t("runtimes.defaultRuntime", { name: data?.defaultRuntime ?? "—" })}
              </div>
            </div>
            <span
              className={cn("inline-flex items-center gap-1.5 text-xs", toneClasses[hostTone].text)}
            >
              <span className={cn("size-1.5 rounded-full", toneClasses[hostTone].dot)} />
              {data ? t("runtimes.online") : t("runtimes.offline")}
            </span>
          </Card>

          <div className="flex flex-col gap-2.5">
            {tiers.map((rt) => (
              <Card
                key={rt.id}
                size="sm"
                className={cn("flex-row items-start gap-3 px-4", !rt.available && "opacity-70")}
              >
                <span
                  className={cn(
                    "grid size-8 flex-none place-items-center rounded-lg",
                    rt.available ? toneClasses.success.soft : "bg-muted text-muted-foreground",
                  )}
                >
                  <HugeiconsIcon
                    icon={
                      rt.available
                        ? rt.id === "runc"
                          ? PackageIcon
                          : ShieldCheckIcon
                        : ShieldAlertIcon
                    }
                    className="size-4"
                  />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "text-sm font-semibold",
                        rt.available ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {rt.name}
                    </span>
                    <Badge
                      variant="outline"
                      className={toneClasses[rt.available ? "success" : "neutral"].soft}
                    >
                      {t(rt.available ? "runtimes.available" : "runtimes.unavailable")}
                    </Badge>
                    {rt.detectedAs && rt.detectedAs !== rt.id && (
                      <Badge variant="outline" className={toneClasses.info.soft}>
                        {rt.detectedAs}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">{t(rt.noteKey)}</div>
                </div>

                {rt.isDefault && <Badge variant="secondary">{t("runtimes.default")}</Badge>}
              </Card>
            ))}
          </div>

          {/* The daemon's own answer, unedited. If our matcher and this list
              disagree, the operator can see it rather than trusting us. */}
          <div>
            <div className="mb-1.5 text-xs text-muted-foreground">{t("runtimes.rawHeading")}</div>
            <div className="overflow-x-auto rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              {data && data.runtimes.length > 0 ? data.runtimes.join("  ·  ") : "—"}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

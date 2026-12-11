import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router";
import { useSession } from "@/lib/auth-client";

/**
 * Route guard for admin-only screens.
 *
 * A non-admin who follows a stale link or types the URL lands on `fallback`
 * instead of a page whose every request would come back 403. Renders nothing
 * while the session loads, so an admin never sees a redirect flash.
 */
export function RequireAdmin({ children, fallback }: { children?: ReactNode; fallback: string }) {
  const { data: session, isPending } = useSession();
  if (isPending) return null;
  if (session?.user?.role !== "admin") return <Navigate to={fallback} replace />;
  return children ? <>{children}</> : <Outlet />;
}

/** `/settings` → the first section this user can actually open. */
export function SettingsIndexRedirect() {
  const { data: session, isPending } = useSession();
  if (isPending) return null;
  return (
    <Navigate
      to={session?.user?.role === "admin" ? "/settings/blueprints" : "/settings/profile"}
      replace
    />
  );
}

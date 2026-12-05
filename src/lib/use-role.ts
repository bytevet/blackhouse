import { useSession } from "@/lib/auth-client";

/**
 * Whether the signed-in user is a workspace admin.
 *
 * The one place the client reads the role. It only decides what to *show* —
 * every lifecycle and settings route is `adminMiddleware`-gated on the server,
 * so hiding a control here is courtesy, never enforcement. False while the
 * session is still loading, which errs towards showing less.
 */
export function useIsAdmin(): boolean {
  const { data } = useSession();
  return data?.user?.role === "admin";
}

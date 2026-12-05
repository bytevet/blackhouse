import { useCallback, useEffect, useState } from "react";

/**
 * Desktop notifications: the decision, and the per-device opt-in.
 *
 * The browser's permission is per origin and shared by every person who signs
 * in on this machine, so it cannot be the opt-in on its own — someone who once
 * clicked "Allow" for a colleague would start getting that colleague's DMs. The
 * opt-in is a localStorage flag set only from an explicit click, and nothing
 * here ever calls `requestPermission()` on load.
 */

export const NOTIFY_OPT_IN_KEY = "blackhouse-desktop-notifications";

export type NotifyPermission = "default" | "granted" | "denied" | "unsupported";

export interface NotifyDecisionInput {
  /** The person turned notifications on for this device. */
  optedIn: boolean;
  permission: NotifyPermission;
  /** `document.visibilityState === "visible"`. */
  documentVisible: boolean;
  /** The room on screen, or null on a route that is not a room. */
  activeChannelId: string | null;
  /** The room the frame is about. */
  channelId: string;
}

/**
 * Pure: should a `notify` frame become a desktop notification?
 *
 * Only when the person asked for them on this device, the browser allows it,
 * and they are not already looking at the room — a notification for the
 * message you are reading is noise.
 */
export function shouldNotify(input: NotifyDecisionInput): boolean {
  if (!input.optedIn) return false;
  if (input.permission !== "granted") return false;
  const lookingAtIt = input.documentVisible && input.activeChannelId === input.channelId;
  return !lookingAtIt;
}

export function currentPermission(): NotifyPermission {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") {
    return "unsupported";
  }
  return window.Notification.permission as NotifyPermission;
}

export function readOptIn(): boolean {
  try {
    return window.localStorage.getItem(NOTIFY_OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOptIn(on: boolean) {
  try {
    if (on) window.localStorage.setItem(NOTIFY_OPT_IN_KEY, "1");
    else window.localStorage.removeItem(NOTIFY_OPT_IN_KEY);
  } catch {
    /* private mode — the toggle simply will not persist */
  }
}

/**
 * The control's state. `enable` asks the browser — from the click that calls
 * it, which is the only moment browsers allow the prompt anyway.
 */
export function useDesktopNotifications() {
  const [permission, setPermission] = useState<NotifyPermission>(currentPermission);
  const [optedIn, setOptedIn] = useState<boolean>(readOptIn);

  // Another tab may flip the flag; keep this one in step.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === NOTIFY_OPT_IN_KEY) setOptedIn(readOptIn());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const enable = useCallback(async () => {
    if (currentPermission() === "unsupported") return;
    let next = currentPermission();
    if (next === "default") {
      try {
        next = (await window.Notification.requestPermission()) as NotifyPermission;
      } catch {
        next = currentPermission();
      }
    }
    setPermission(next);
    const on = next === "granted";
    writeOptIn(on);
    setOptedIn(on);
  }, []);

  const disable = useCallback(() => {
    writeOptIn(false);
    setOptedIn(false);
  }, []);

  return {
    permission,
    optedIn,
    active: optedIn && permission === "granted",
    enable,
    disable,
  };
}

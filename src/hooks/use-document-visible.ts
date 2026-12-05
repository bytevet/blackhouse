import { useEffect, useState } from "react";

/**
 * Whether this tab is on screen *and* focused enough to count as reading:
 * visible, and re-checked when the window regains focus. A room is only
 * marked read while this is true — a background tab must keep its badges.
 */
export function useDocumentVisible(): boolean {
  const read = () => typeof document === "undefined" || document.visibilityState === "visible";
  const [visible, setVisible] = useState(read);
  useEffect(() => {
    const update = () => setVisible(read());
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return visible;
}

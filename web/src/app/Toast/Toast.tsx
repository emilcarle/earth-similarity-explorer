import { useEffect } from "react";
import { TOAST_DURATION_MS } from "../../settings";
import { store, useAppStore } from "../../state/store";
import "./Toast.css";

/** An error message above the toolbar, which goes after a few seconds. */
export function Toast() {
  const toast = useAppStore((state) => state.toast);

  // Each message hides after TOAST_DURATION_MS, unless a newer one has replaced it
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (store.getState().toast?.id === toast.id) {
        store.setState({ toast: null });
      }
    }, TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return toast ? (
    <div className="toast panel" role="status" key={toast.id}>
      {toast.text}
    </div>
  ) : null;
}

// Short messages shown in the corner (NoticeToast), for things the user must
// know about but that don't belong to one panel: a save that failed, a folder
// that couldn't be opened, or something deleted that can still be brought back.

import i18n from "@/lib/i18n";

export const NOTICE_EVENT = "marven:notice";

export interface Notice {
  text: string;
  tone?: "info" | "error";
  /** Offered as a button; the notice closes when it's pressed. */
  action?: { label: string; run: () => void };
}

export function showNotice(notice: Notice): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Notice>(NOTICE_EVENT, { detail: notice }));
}

/**
 * Says something was removed and offers to bring it back. `undo` can run after
 * the panel that called this is gone, so it must not rely on that panel's state.
 */
export function showUndo(text: string, undo: () => unknown): void {
  showNotice({
    text,
    action: {
      label: i18n.t("cleared.undo"),
      run: async () => {
        try {
          await undo();
        } catch {
          showNotice({ tone: "error", text: i18n.t("undo.failed") });
        }
      },
    },
  });
}

/** `list` with `item` back at `index`, or at the end when the list is shorter now. */
export function putBack<T>(list: T[], index: number, item: T): T[] {
  const at = index < 0 ? list.length : Math.min(index, list.length);
  return [...list.slice(0, at), item, ...list.slice(at)];
}

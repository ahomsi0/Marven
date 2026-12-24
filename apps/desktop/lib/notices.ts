// Short messages shown in the corner (NoticeToast), for things the user must
// know about but that don't belong to one panel: a save that failed, a folder
// that couldn't be opened, or a cleared chat that can still be brought back.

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

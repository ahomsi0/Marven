// How the agent workspace shares its width between the file column, the editor
// and the docked chat. The two side panels keep the width the user dragged them
// to while there is room; the editor never drops below EDITOR_MIN because of
// them. They shrink first, and when even that isn't enough one of them goes.

export const EDITOR_MIN = 360;
export const FILES_MIN = 180;
export const FILES_MAX = 500;
export const CHAT_MIN = 320;
export const CHAT_MAX = 640;

export interface PaneWidths {
  /** null: not shown. */
  files: number | null;
  chat: number | null;
}

/** Whether the chat can sit beside the editor at all. */
export const chatFitsBeside = (total: number) => total === 0 || total >= EDITOR_MIN + CHAT_MIN;

/**
 * The widths to draw. `wanted` is what the user has open, at the size they
 * picked; `prefer` is the side panel they used last, which stays when only one
 * fits. A `total` of 0 means the window hasn't been measured yet.
 */
export function fitPanes(total: number, wanted: PaneWidths, prefer: "files" | "chat"): PaneWidths {
  let { files, chat } = wanted;
  if (total === 0) return { files, chat };
  if (chat !== null && !chatFitsBeside(total)) chat = null;
  if (chat !== null && files !== null && total < EDITOR_MIN + CHAT_MIN + FILES_MIN) {
    if (prefer === "files") chat = null;
    else files = null;
  }
  // Too narrow even for the files alone: only if they were asked for just now.
  if (files !== null && total < EDITOR_MIN + FILES_MIN && prefer !== "files") files = null;

  const room = total - EDITOR_MIN;
  if (chat !== null) chat = Math.max(CHAT_MIN, Math.min(chat, room - (files ?? 0)));
  if (files !== null) files = Math.max(FILES_MIN, Math.min(files, room - (chat ?? 0)));
  return { files, chat };
}

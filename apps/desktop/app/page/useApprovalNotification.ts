import { useEffect, useRef } from "react";
import i18n from "@/lib/i18n";
import { notifyUser } from "@/lib/notify";
import type { ToolCallState } from "@/types";

/**
 * The agent waits until an approval is answered, so say so when Marven isn't
 * the window in front: as it starts to wait, or if the user leaves before
 * answering. Once per approval, and without the command itself, since
 * notifications can show on a locked screen.
 */
export function useApprovalNotification(call: ToolCallState | undefined, folder: string): void {
  const told = useRef<string | null>(null);
  const id = call?.callId;
  const tool = call?.tool;
  useEffect(() => {
    if (!id) return;
    const tell = () => {
      if (told.current === id || document.hasFocus()) return;
      told.current = id;
      const what = tool === "run_command" ? "command" : tool === "write_file" || tool === "apply_patch" ? "change" : "other";
      notifyUser(i18n.t("approval.notifyTitle"), i18n.t(`approval.notify_${what}`, { folder }));
    };
    tell();
    // hasFocus() is still true while the blur event runs.
    const onBlur = () => setTimeout(tell, 0);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [id, tool, folder]);
}

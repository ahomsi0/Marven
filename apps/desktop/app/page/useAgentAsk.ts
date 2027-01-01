import { useEffect, useMemo, useRef } from "react";
import i18n from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import { approvalAsk } from "@/lib/notch/work";
import type { ToolCallState } from "@/types";

/**
 * What the agent wants to do, for the pill, and the user's answer given by
 * voice, in the pill or to Mini Me. An answer only ever counts for the call it
 * was given to.
 */
export function useAgentAsk(call: ToolCallState | undefined, approve: (callId: string, accept: boolean) => Promise<void>) {
  const ask = useMemo(
    () => (call ? approvalAsk(call) : null),
    // The call object is new on every stream event; its id says which one waits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [call?.callId],
  );
  const since = useRef({ id: "", at: 0 });
  if (since.current.id !== (ask?.id ?? "")) since.current = { id: ask?.id ?? "", at: Date.now() };

  /** `saidAt`: when a spoken answer began. Said before the question was up, it was for something else. */
  function answer(id: string, accept: boolean, saidAt?: number) {
    if (!ask || ask.id !== id) return;
    if (accept && !ask.whole) return showNotice({ tone: "error", text: i18n.t("voiceRequests.agentAsksLong") });
    if (accept && saidAt !== undefined && saidAt < since.current.at) return;
    // The card stays when it didn't get through.
    void approve(id, accept).catch(() => {});
  }
  const latest = useRef(answer);
  latest.current = answer;
  useEffect(() => {
    // He has checked when it was said.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).marvenElectron?.onCompanionAnswerAgent?.((said: { id: string; accept: boolean }) => latest.current(said.id, said.accept));
  }, []);

  return { ask, answer };
}

"use client";

import { useCallback, useEffect, useState } from "react";

export interface UpdateInfo {
  type: "idle" | "checking" | "up-to-date" | "available" | "progress" | "ready" | "error";
  version?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  /** Speed over the last few seconds. */
  bytesPerSecond?: number;
  secondsLeft?: number;
  /** No data has arrived for a while. */
  stalled?: boolean;
  message?: string;
}

interface UpdateBridge {
  getUpdateStatus?: () => Promise<UpdateInfo | null>;
  onUpdateStatus?: (cb: (info: UpdateInfo) => void) => () => void;
  checkForUpdates?: () => Promise<unknown>;
}

/** Marven's own updates: what the updater last said, also from before this was shown. */
export function useUpdateStatus() {
  const [update, setUpdate] = useState<UpdateInfo>({ type: "idle" });

  useEffect(() => {
    const bridge = (window as { marvenElectron?: UpdateBridge }).marvenElectron;
    if (!bridge?.onUpdateStatus) return;
    let heard = false;
    const unsubscribe = bridge.onUpdateStatus((info) => {
      heard = true;
      setUpdate(info);
    });
    void bridge.getUpdateStatus?.().then((info) => {
      // An old "nothing new" or error isn't worth showing before the user asks.
      const current = info && ["available", "progress", "ready"].includes(info.type);
      if (current && !heard) setUpdate(info);
    }).catch(() => {});
    return () => {
      heard = true;
      unsubscribe?.();
    };
  }, []);

  const check = useCallback(async () => {
    setUpdate({ type: "checking" });
    await (window as { marvenElectron?: UpdateBridge }).marvenElectron?.checkForUpdates?.();
  }, []);

  return { update, check };
}

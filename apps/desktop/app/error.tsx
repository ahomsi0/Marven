"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/app/components/marven/ErrorScreen";

const RETRY_MS = 5000;

/** A display error in one of Marven's windows. */
export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  // Mini Me, its preview and the notch are small see-through windows with no
  // room for a message, so they try again by themselves.
  const small = usePathname() !== "/";
  useEffect(() => {
    if (!small) return;
    const timer = setTimeout(reset, RETRY_MS);
    return () => clearTimeout(timer);
  }, [small, reset]);
  return small ? null : <ErrorScreen error={error} />;
}

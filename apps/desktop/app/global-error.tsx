"use client";

import "./globals.css";
import { ErrorScreen } from "@/app/components/marven/ErrorScreen";
import { LanguageBoot } from "@/app/components/marven/LanguageBoot";
import { ThemeBoot } from "@/app/components/marven/ThemeBoot";

/** An error in the root layout itself, which this page then replaces. */
export default function GlobalError({ error }: { error: Error }) {
  return (
    <html lang="en" dir="ltr">
      <body>
        <LanguageBoot />
        <ThemeBoot />
        <ErrorScreen error={error} />
      </body>
    </html>
  );
}

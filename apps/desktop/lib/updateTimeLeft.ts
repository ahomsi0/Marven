import type { TFunction } from "i18next";
import type { UpdateInfo } from "@/hooks/useUpdateStatus";

/** "About 3 minutes left" for an update being downloaded, or what it is waiting for. */
export function updateTimeLeft(update: UpdateInfo, t: TFunction, language: string): string {
  if (update.stalled) return t("settings.about.stalled");
  if (update.total && (update.transferred ?? 0) >= update.total) return t("settings.about.finishing");
  const left = update.secondsLeft;
  if (left === undefined) return "";
  if (left < 10) return t("settings.about.fewSecondsLeft");
  // Rounded, since the speed is never steady enough for more.
  const [amount, unit] =
    left <= 50 ? [Math.ceil(left / 10) * 10, "second"]
    : left < 90 * 60 ? [Math.max(1, Math.round(left / 60)), "minute"]
    : [Math.round(left / 3600), "hour"];
  // Same digits as the rest of the Arabic screens.
  const locale = language === "ar" ? "ar-u-nu-latn" : language;
  const time = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(amount);
  return t("settings.about.timeLeft", { time });
}

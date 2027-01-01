"use client";

import { getGreeting } from "@/app/page/chatHelpers";
import { useT } from "@/lib/i18n";
import { Icon, type IconName } from "./Icons";
import { MarvenLogo } from "./MarvenLogo";

interface StartScreenProps {
  userName?: string;
  /** The chat to carry on with; no card without one. */
  lastChat?: { id: string; name: string };
  onOpenChat: (id: string) => void;
  onExplainFile: () => void;
  onOpenProject: () => void;
  onPlan: () => void;
}

/** What an empty chat shows: a greeting and a few ways to begin. */
export function StartScreen({ userName, lastChat, onOpenChat, onExplainFile, onOpenProject, onPlan }: StartScreenProps) {
  const { t } = useT();
  const timeOfDay = getGreeting();
  const name = userName?.trim();
  const cards: { icon: IconName; title: string; hint: string; onClick: () => void }[] = [
    ...(lastChat ? [{ icon: "chat-circle" as const, title: t("start.carryOn"), hint: lastChat.name, onClick: () => onOpenChat(lastChat.id) }] : []),
    { icon: "file-text", title: t("start.explain"), hint: t("start.explainHint"), onClick: onExplainFile },
    { icon: "folder-open", title: t("start.project"), hint: t("start.projectHint"), onClick: onOpenProject },
    { icon: "sparkle", title: t("start.plan"), hint: t("start.planHint"), onClick: onPlan },
  ];
  return (
    <div className="message-in @container">
      <MarvenLogo size={44} decorative className="-ms-1.5" />
      <h2 className="mt-4 break-words text-display font-semibold ltr:tracking-tight text-[var(--m-text)]">
        {name ? t("start.greeting", { timeOfDay, name }) : timeOfDay}
      </h2>
      <p className="mt-1.5 text-body text-[var(--m-text-muted)]">{t("start.hint")}</p>
      <ul className="mt-6 grid gap-2.5 @md:grid-cols-2">
        {cards.map((card) => (
          // Three cards: the last one takes the whole second row.
          <li key={card.icon} className="min-w-0 @md:last:odd:col-span-2">
            <button
              type="button"
              onClick={card.onClick}
              className="flex w-full items-center gap-3.5 rounded-xl bg-[var(--m-surface-2)] px-4 py-3 text-start transition duration-150 hover:bg-[var(--m-surface-3)] active:scale-[0.99]"
            >
              <Icon name={card.icon} className="h-5 w-5 text-[var(--m-text-muted)]" />
              <span className="min-w-0">
                <span className="block truncate text-row font-medium text-[var(--m-text)]">{card.title}</span>
                <span className="block truncate text-ui text-[var(--m-text-muted)]"><bdi>{card.hint}</bdi></span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

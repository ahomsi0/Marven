"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { DIALOG_BOX, DIALOG_SHADE, DIALOG_TITLE } from "./AlertDialog";
import { Icon } from "./Icons";
import { IconButton } from "./IconButton";
import { MarvenLogo } from "./MarvenLogo";
import { choiceClass } from "./settings/styles";
import { APP_LANGUAGES, setAppLanguage, useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";

interface LanguageModalProps {
  onClose: () => void;
}

/**
 * App-language picker, styled like the Settings overlay. Choosing a language
 * applies it immediately — the dialog itself re-renders in that language.
 * Rendered into <body> so it isn't positioned or clipped by the sidebar.
 */
export function LanguageModal({ onClose }: LanguageModalProps) {
  const { t, i18n } = useT();
  useOverlayGuard();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className={DIALOG_SHADE} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="language-modal-title"
        className={`${DIALOG_BOX} max-w-[440px] p-5`}
      >
        <div className="flex items-center gap-2.5">
          <MarvenLogo size={22} decorative />
          <h1 id="language-modal-title" className={`min-w-0 flex-1 ${DIALOG_TITLE}`}>
            {t("account.appLanguage")}
          </h1>
          <IconButton icon="x" label={t("account.close")} onClick={onClose} className="-me-1" />
        </div>

        <p className="mb-4 mt-1.5 text-ui text-[var(--m-text-muted)]">{t("account.languageHint")}</p>
        <div role="radiogroup" aria-label={t("account.appLanguage")} className="grid grid-cols-2 gap-3">
          {APP_LANGUAGES.map((l) => {
            const selected = i18n.language === l.code;
            return (
              <button
                key={l.code}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setAppLanguage(l.code)}
                className={`relative flex flex-col items-start gap-0.5 px-3.5 py-3 ${choiceClass(selected)}`}
              >
                <span lang={l.code} dir={l.dir} className="text-title font-semibold text-[var(--m-text)]">
                  {t(`account.languageSample_${l.code}`)}
                </span>
                <span lang={l.code} className="text-ui text-[var(--m-text)]">
                  {l.label}
                </span>
                <span className="text-caption text-[var(--m-text-muted)]">
                  {l.dir === "rtl" ? t("account.dirRtl") : t("account.dirLtr")}
                </span>
                {selected && <Icon name="check" className="absolute end-3 top-3.5 text-[var(--m-accent)]" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}

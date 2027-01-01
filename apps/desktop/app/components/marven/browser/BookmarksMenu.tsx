"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { showUndo } from "@/lib/notices";
import { IconButton } from "../IconButton";
import { inputClass, menuClass } from "../settings/styles";
import { hostOf, type Bookmark, type BrowserBridge } from "@/lib/inAppBrowser";

interface BookmarksMenuProps {
  bridge: BrowserBridge;
  onOpen: (url: string) => void;
  onChanged: () => void;
}

export function BookmarksMenu({ bridge, onOpen, onChanged }: BookmarksMenuProps) {
  const { t } = useT();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Bookmark[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    void bridge.listBookmarks(query).then((list) => {
      if (live) setItems(list);
    });
    return () => {
      live = false;
    };
  }, [bridge, query, version]);

  return (
    <div className={`on-raised absolute end-0 top-full z-30 mt-1.5 w-72 ${menuClass}`}>
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("browser.searchBookmarks")}
        aria-label={t("browser.searchBookmarks")}
        className={`mb-1 ${inputClass}`}
      />
      {items.length === 0 ? (
        <p className="px-2.5 py-3 text-center text-ui text-[var(--m-text-muted)]">{t("browser.noBookmarks")}</p>
      ) : (
        <ul className="max-h-72 overflow-y-auto">
          {items.map((b) => (
            <li key={b.id} className="group flex items-center rounded-lg transition-colors hover:bg-[var(--m-surface-3)]">
              <button type="button" onClick={() => onOpen(b.url)} className="flex min-w-0 flex-1 flex-col items-start rounded-lg px-2.5 py-1.5 text-start">
                <span className="w-full truncate text-ui text-[var(--m-text)]">{b.title || b.url}</span>
                <span dir="ltr" className="w-full truncate text-caption text-[var(--m-text-muted)]">{hostOf(b.url)}</span>
              </button>
              <IconButton
                icon="trash"
                label={t("browser.removeBookmark")}
                onClick={() =>
                  void bridge.removeBookmark(b.id).then(() => {
                    setVersion((v) => v + 1);
                    onChanged();
                    showUndo(t("undo.deleted", { name: b.title || b.url }), async () => {
                      if (!(await bridge.isBookmarked(b.url))) await bridge.toggleBookmark(b.url, b.title);
                      setVersion((v) => v + 1);
                      onChanged();
                    });
                  })
                }
                className="me-1 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

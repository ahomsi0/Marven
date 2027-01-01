"use client";

import { useEffect, useState } from "react";
import { getFormatOnSave, setFormatOnSave } from "@/lib/formatOnSave";
import { useT } from "@/lib/i18n";
import { Row, Switch } from "../primitives";

// Called by SettingsModal so the toggle is loaded once, not on every visit.
export function useEditorSettings() {
  const [formatOnSave, setFormatOnSaveState] = useState<boolean>(true);
  useEffect(() => {
    setFormatOnSaveState(getFormatOnSave());
  }, []);
  return { formatOnSave, setFormatOnSaveState };
}

export type EditorSettings = ReturnType<typeof useEditorSettings>;

export function EditorSection({ settings }: { settings: EditorSettings }) {
  const { t: tr } = useT();
  const { formatOnSave, setFormatOnSaveState } = settings;

  return (
    <Row label={tr("settings.general.formatOnSave")} hint={tr("settings.general.formatOnSaveHint")}>
      <Switch
        label={tr("settings.general.formatOnSave")}
        checked={formatOnSave}
        onChange={(next) => {
          setFormatOnSaveState(next);
          setFormatOnSave(next);
        }}
      />
    </Row>
  );
}

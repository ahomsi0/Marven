// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_KEYBINDINGS, getBindingCombo, resetKeybindings, saveKeybindings, type KeyCombo } from "@/lib/keybindings";
import { useBindingLabels } from "./useBindingLabels";
import { useEditorShortcuts, type EditorShortcuts } from "./useEditorShortcuts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The other two work everywhere, so ChatLayout handles them.
const ids = DEFAULT_KEYBINDINGS.map((kb) => kb.id).filter((id) => id !== "command-palette" && id !== "open-settings");
let ran: string[];
let labels: (id: string) => string;
let root: Root;

function Harness() {
  labels = useBindingLabels();
  useEditorShortcuts(Object.fromEntries(ids.map((id) => [id, () => ran.push(id)])) as unknown as EditorShortcuts);
  return null;
}
const press = (c: KeyCombo) => {
  const e = new KeyboardEvent("keydown", { key: c.key, metaKey: c.meta, ctrlKey: c.ctrl, altKey: c.alt, shiftKey: c.shift, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
};

describe.each([["MacIntel", true], ["Win32", false]])("shortcuts on %s", (platform, isMac) => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { platform });
    localStorage.clear();
    ran = [];
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Harness)));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("each works with its default, then only with the keys it was changed to", () => {
    const changed: KeyCombo = { key: "f9", meta: false, ctrl: true, alt: false, shift: true };
    for (const id of ids) {
      const before = getBindingCombo(id, isMac)!;
      press(before);
      expect(ran).toEqual([id]);
      act(() => saveKeybindings({ [id]: isMac ? "⌃⇧F9" : "Ctrl+Shift+F9" }));
      expect(labels(id)).toBe(isMac ? "⌃⇧F9" : "Ctrl+Shift+F9");
      ran = [];
      expect(press(before)).toBe(false);
      expect(press(changed)).toBe(true);
      expect(ran).toEqual([id]);
      act(() => resetKeybindings());
      ran = [];
    }
  });

  it("no two share their default keys", () => {
    const all = DEFAULT_KEYBINDINGS.map((kb) => JSON.stringify(getBindingCombo(kb.id, isMac)));
    expect(new Set(all).size).toBe(all.length);
  });

  it("leaves the keys to an open dialog", () => {
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("aria-modal", "true");
    press(getBindingCombo("close-tab", isMac)!);
    dialog.remove();
    expect(ran).toEqual([]);
  });
});

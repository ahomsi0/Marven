import { describe, expect, it } from "vitest";
import { EDITOR_MIN, fitPanes, fitSidePanel } from "./paneSizes";

const both = { files: 240, chat: 400 };
const editor = (total: number, p: { files: number | null; chat: number | null }) => total - (p.files ?? 0) - (p.chat ?? 0);

describe("fitPanes", () => {
  it("keeps the picked widths while there is room", () => {
    expect(fitPanes(1400, both, "chat")).toEqual(both);
    expect(fitPanes(0, both, "chat")).toEqual(both);
  });

  it("shrinks the chat, then the files, before the editor goes below its minimum", () => {
    expect(fitPanes(960, both, "chat")).toEqual({ files: 240, chat: 360 });
    expect(fitPanes(880, both, "chat")).toEqual({ files: 200, chat: 320 });
  });

  it("drops the panel that wasn't used last when both don't fit", () => {
    expect(fitPanes(800, both, "chat")).toEqual({ files: null, chat: 400 });
    expect(fitPanes(800, both, "files")).toEqual({ files: 240, chat: null });
  });

  it("shows the editor without the chat in the smallest window with the sidebar open", () => {
    expect(fitPanes(640, both, "chat")).toEqual({ files: 240, chat: null });
  });

  it("never squeezes the editor unless the files were just asked for", () => {
    for (let total = EDITOR_MIN; total <= 1600; total += 10) {
      expect(editor(total, fitPanes(total, { files: 500, chat: 640 }, "chat"))).toBeGreaterThanOrEqual(EDITOR_MIN);
    }
    expect(fitPanes(450, both, "files")).toEqual({ files: 180, chat: null });
  });
});

describe("fitSidePanel (Chat first)", () => {
  it("gives the panel its share, or the width it was dragged to, and the chat the rest", () => {
    expect(fitSidePanel(1400, { files: null, panel: null }, "chat")).toEqual({ files: null, chat: 630, panel: 770 });
    expect(fitSidePanel(1400, { files: 220, panel: 600 }, "chat")).toEqual({ files: 220, chat: 800, panel: 600 });
  });
  it("keeps room for the chat and for the editor beside the files", () => {
    expect(fitSidePanel(1000, { files: null, panel: 900 }, "chat")).toEqual({ files: null, chat: 320, panel: 680 });
    expect(fitSidePanel(1000, { files: 400, panel: 380 }, "chat")).toEqual({ files: 180, chat: 460, panel: 540 });
  });
  it("keeps what was used last when not everything fits", () => {
    expect(fitSidePanel(800, { files: 220, panel: null }, "chat")).toMatchObject({ files: null, chat: 360 });
    expect(fitSidePanel(800, { files: 220, panel: null }, "files")).toEqual({ files: 220, chat: null, panel: 800 });
    expect(fitSidePanel(600, { files: null, panel: null }, "chat")).toEqual({ files: null, chat: null, panel: 600 });
  });
});

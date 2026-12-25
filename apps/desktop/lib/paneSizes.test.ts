import { describe, expect, it } from "vitest";
import { EDITOR_MIN, fitPanes } from "./paneSizes";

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

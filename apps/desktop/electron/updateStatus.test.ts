import { expect, it, vi } from "vitest";
import { createUpdateStatus } from "./updateStatus";

it("remembers a waiting update through later checks", () => {
  const send = vi.fn();
  const status = createUpdateStatus(send);
  expect(status.current()).toBeNull();
  status.report({ type: "available", version: "2.0.0" });
  status.report({ type: "progress", percent: 40 });
  // Progress reports don't carry the version; the window still shows it.
  expect(status.current()).toEqual({ type: "progress", percent: 40, version: "2.0.0" });
  status.report({ type: "ready", version: "2.0.0" });
  status.report({ type: "error", message: "offline" });
  status.report({ type: "up-to-date" });
  expect(status.current()).toEqual({ type: "ready", version: "2.0.0" });
  expect(send).toHaveBeenLastCalledWith({ type: "ready", version: "2.0.0" });
  status.report({ type: "ready", version: "2.0.1" });
  expect(status.current()).toEqual({ type: "ready", version: "2.0.1" });
});

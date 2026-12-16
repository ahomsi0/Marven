import { describe, expect, it } from "vitest";
import { isStopCommand } from "./stopCommand";

describe("isStopCommand", () => {
  it.each(["stop", "Stop.", "stop it", "please stop", "cancel that", "never mind", "nevermind", "stop talking", "Shut up!"])(
    "%j stops",
    (t) => expect(isStopCommand(t)).toBe(true),
  );
  it.each(["stop the server and restart it", "what does cancel do", "don't stop", "", "stopwatch"])(
    "%j is a normal request",
    (t) => expect(isStopCommand(t)).toBe(false),
  );
});

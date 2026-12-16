import { describe, expect, it } from "vitest";
import { temperatureUnitFor, wmoCodeToDescription } from "./weather";

describe("weather helpers", () => {
  it("names every Open-Meteo code", () => {
    for (const code of [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]) {
      expect(wmoCodeToDescription(code), String(code)).not.toBe("Unknown");
    }
  });
  it("uses Fahrenheit where people read it", () => {
    expect(temperatureUnitFor("US")).toBe("F");
    expect(temperatureUnitFor("gb")).toBe("C");
    expect(temperatureUnitFor(undefined)).toBe("C");
  });
});

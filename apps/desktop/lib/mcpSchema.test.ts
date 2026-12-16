import { describe, expect, it } from "vitest";
import { mcpToolToDefinition } from "./mcpClient";

describe("mcpToolToDefinition", () => {
  it("keeps nested objects, array items, enums and required fields", () => {
    const def = mcpToolToDefinition("files", {
      name: "edit",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "File" },
          edits: {
            type: "array",
            items: { type: "object", properties: { old: { type: "string" }, count: { type: "integer" } }, required: ["old"] },
          },
          mode: { type: ["string", "null"], enum: ["a", "b"] },
          tags: { type: "array" },
        },
        required: ["path"],
      },
    } as never);
    expect(def.parameters.required).toEqual(["path"]);
    expect(def.parameters.properties.edits).toEqual({
      type: "array",
      items: { type: "object", properties: { old: { type: "string" }, count: { type: "number" } }, required: ["old"] },
    });
    expect(def.parameters.properties.mode).toEqual({ type: "string", enum: ["a", "b"] });
    // OpenAI refuses an array without items.
    expect(def.parameters.properties.tags).toEqual({ type: "array", items: { type: "string" } });
  });

  it("makes names providers accept even when the server name has spaces", () => {
    const def = mcpToolToDefinition("My Files (local)", { name: "read.file", inputSchema: { type: "object" } } as never);
    expect(def.name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(def.name).toBe("My_Files_local__read_file");
    expect(def.parameters.properties).toEqual({});
  });
});

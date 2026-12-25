import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "@/app/api/keys/check/route";
import { findLocalServers } from "./localServers";

let answer: (url: string, init?: RequestInit) => Response | Promise<Response>;
const asked = vi.fn();
beforeEach(() => {
  asked.mockClear();
  for (const name of ["OLLAMA_URL", "LM_STUDIO_URL", "LLAMA_SERVER_URL"]) vi.stubEnv(name, "");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { asked(url, init); return answer(url, init); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("AI apps on this computer", () => {
  it("finds what's running and the models that can chat here", async () => {
    answer = (url) => {
      if (url.includes(":11434")) return Response.json({ models: [{ name: "nomic-embed-text:latest" }, { name: "gpt-oss:120b-cloud" }, { name: "qwen2.5-coder:7b" }] });
      if (url.includes(":1234")) return Response.json({ data: [] });
      throw new TypeError("refused");
    };
    const [ollama, lmstudio, llama] = await findLocalServers();
    expect(ollama).toMatchObject({ running: true, onThisComputer: true, models: ["qwen2.5-coder:7b"], address: "localhost:11434" });
    expect(lmstudio).toMatchObject({ running: true, models: [] });
    expect(llama).toMatchObject({ running: false, models: [] });
  });

  it("isn't fooled by something else on the port, and knows another computer's address", async () => {
    vi.stubEnv("OLLAMA_URL", "http://192.168.1.20:11434/");
    answer = (url) => (url.includes(":8080") ? new Response("<html>") : url.includes(":1234") ? Response.json({ hello: 1 }) : Response.json({ models: [{ name: "a" }] }));
    const [ollama, lmstudio, llama] = await findLocalServers();
    expect(ollama).toMatchObject({ running: true, onThisComputer: false, address: "192.168.1.20:11434" });
    expect([lmstudio.running, llama.running]).toEqual([false, false]);
  });
});

describe("POST /api/keys/check", () => {
  const check = async (body: unknown) => {
    const res = await POST({ json: async () => body } as unknown as NextRequest);
    return { status: res.status, ...(await res.json()) };
  };

  it("asks only the key's own provider, and tells a wrong key from no answer", async () => {
    answer = () => Response.json({});
    expect(await check({ provider: "anthropic", key: " sk-1 " })).toMatchObject({ result: "works" });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][0]).toBe("https://api.anthropic.com/v1/models");
    expect(asked.mock.calls[0][1].headers["x-api-key"]).toBe("sk-1");
    answer = () => new Response("", { status: 401 });
    expect(await check({ provider: "groq", key: "k" })).toMatchObject({ result: "wrong" });
    answer = () => new Response("", { status: 503 });
    expect(await check({ provider: "groq", key: "k" })).toMatchObject({ result: "unknown" });
    answer = () => { throw new TypeError("offline"); };
    expect(await check({ provider: "groq", key: "k" })).toMatchObject({ result: "unknown" });
  });

  it("refuses unknown providers and unusable keys without asking anyone", async () => {
    expect(await check({ provider: "constructor", key: "k" })).toMatchObject({ status: 400 });
    expect(await check({ provider: "groq", key: " " })).toMatchObject({ status: 400 });
    expect(await check(null)).toMatchObject({ status: 400 });
    expect(await check({ provider: "groq", key: "a\nb" })).toMatchObject({ result: "wrong" });
    expect(asked).not.toHaveBeenCalled();
  });
});

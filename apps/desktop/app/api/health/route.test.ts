import { afterEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { GET } from "./route";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createNonce, isValidHealthProof } = require("../../../electron/loopbackGuard.js");

function makeReq(nonce?: string): NextRequest {
  return {
    headers: new Headers(nonce ? { "x-marven-health-nonce": nonce } : undefined),
  } as unknown as NextRequest;
}

const originalToken = process.env.MARVEN_HEALTH_TOKEN;

afterEach(() => {
  if (originalToken === undefined) delete process.env.MARVEN_HEALTH_TOKEN;
  else process.env.MARVEN_HEALTH_TOKEN = originalToken;
});

describe("GET /api/health", () => {
  it("proves it knows the secret without revealing it", async () => {
    process.env.MARVEN_HEALTH_TOKEN = "test-token";
    const nonce = createNonce();
    const res = await GET(makeReq(nonce));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.service).toBe("marven");
    expect(isValidHealthProof("test-token", nonce, body.proof)).toBe(true);
    expect(isValidHealthProof("other-token", nonce, body.proof)).toBe(false);
    expect(JSON.stringify(body)).not.toContain("test-token");
  });

  it("refuses a request without a well-formed nonce", async () => {
    process.env.MARVEN_HEALTH_TOKEN = "test-token";
    expect((await GET(makeReq())).status).toBe(400);
    expect((await GET(makeReq("not-hex"))).status).toBe(400);
  });
});

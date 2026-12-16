import { afterEach, describe, expect, it } from "vitest";
import net from "node:net";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const guard = require("./loopbackGuard.js");

const open: net.Server[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))));
});

function listen(host: string, onConn?: (s: net.Socket) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer(onConn ?? ((s) => s.end()));
    server.once("error", reject);
    server.listen({ port: 0, host }, () => {
      open.push(server);
      resolve((server.address() as net.AddressInfo).port);
    });
  });
}

describe("health proof", () => {
  it("accepts only the HMAC of the nonce under the same secret", () => {
    const nonce = guard.createNonce();
    const proof = guard.healthProof("s3cret", nonce);
    expect(guard.isValidHealthProof("s3cret", nonce, proof)).toBe(true);
    expect(guard.isValidHealthProof("s3cret", guard.createNonce(), proof)).toBe(false);
    expect(guard.isValidHealthProof("other", nonce, proof)).toBe(false);
    expect(guard.isValidHealthProof("s3cret", nonce, "s3cret")).toBe(false);
    expect(guard.isValidHealthProof("s3cret", nonce, undefined)).toBe(false);
  });
});

describe("probePort", () => {
  it("tells a taken port from a free one", async () => {
    const port = await listen("127.0.0.1");
    expect(await guard.probePort(port, "127.0.0.1")).toBe("in-use");
    await new Promise((r) => open.pop()!.close(() => r(null)));
    expect(await guard.probePort(port, "127.0.0.1")).toBe("free");
  });
});

describe("claimIpv6Loopback", () => {
  it("forwards [::1] to 127.0.0.1, and reports a port someone else holds", async () => {
    const port = await listen("127.0.0.1", (s) => s.end("from-ipv4"));
    const claim = await guard.claimIpv6Loopback(port);
    expect(claim.ok).toBe(true);
    if (!claim.server) return; // no IPv6 loopback on this machine: nothing to squat
    open.push(claim.server);

    const reply = await new Promise<string>((resolve, reject) => {
      const c = net.createConnection({ port, host: "::1" });
      let data = "";
      c.on("data", (d) => (data += d));
      c.on("end", () => resolve(data));
      c.on("error", reject);
    });
    expect(reply).toBe("from-ipv4");

    const again = await guard.claimIpv6Loopback(port);
    expect(again.ok).toBe(false);
  });
});

// electron/loopbackGuard.js
//
// Keeps another local program from standing in for Marven's embedded server.
//
// The server listens on 127.0.0.1:<port> and the window loads
// http://localhost:<port>. A program that grabbed the port first, on either
// 127.0.0.1 or [::1] (Chromium tries both for "localhost"), could serve its
// own page in Marven's window, which has the preload bridge. Two defences:
//
// 1. The health check proves the server knows the per-launch secret without
//    sending it: the main process sends a random nonce and expects back
//    HMAC-SHA256(secret, nonce). A squatter sees only the nonce.
// 2. The main process claims [::1]:<port> itself and forwards it to
//    127.0.0.1:<port>, so nobody else can answer "localhost" over IPv6.
//
// Kept free of Electron imports so it can be unit-tested.

const crypto = require('crypto');
const net = require('net');

const HEALTH_NONCE_HEADER = 'x-marven-health-nonce';

function createNonce() {
  return crypto.randomBytes(32).toString('hex');
}

/** HMAC-SHA256 of the nonce under the per-launch secret, hex. */
function healthProof(secret, nonce) {
  return crypto.createHmac('sha256', String(secret)).update(String(nonce)).digest('hex');
}

/** Whether `proof` is the right answer for `nonce`, compared in constant time. */
function isValidHealthProof(secret, nonce, proof) {
  if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) return false;
  const expected = Buffer.from(healthProof(secret, nonce), 'hex');
  return crypto.timingSafeEqual(expected, Buffer.from(proof, 'hex'));
}

/**
 * Whether nothing is listening on host:port, by trying to bind it briefly.
 * Resolves 'free', 'in-use', or 'unavailable' (the address doesn't exist on
 * this machine, e.g. no IPv6).
 */
function probePort(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') resolve('in-use');
      else resolve('unavailable');
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve('free'));
    });
  });
}

/**
 * Listens on [::1]:port and forwards every connection to 127.0.0.1:port.
 * Resolves { ok: true, server } once listening, { ok: true, server: null }
 * when the machine has no IPv6 loopback (then nobody else can use it either),
 * and { ok: false } when another program already holds it.
 */
function claimIpv6Loopback(port) {
  return new Promise((resolve) => {
    const server = net.createServer((client) => {
      const upstream = net.createConnection({ port, host: '127.0.0.1' });
      client.pipe(upstream);
      upstream.pipe(client);
      const close = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', close);
      upstream.on('error', close);
    });
    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') resolve({ ok: false });
      else resolve({ ok: true, server: null });
    });
    server.listen({ port, host: '::1', ipv6Only: true, exclusive: true }, () => {
      resolve({ ok: true, server });
    });
  });
}

module.exports = {
  HEALTH_NONCE_HEADER,
  createNonce,
  healthProof,
  isValidHealthProof,
  probePort,
  claimIpv6Loopback,
};

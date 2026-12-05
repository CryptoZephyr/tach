import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp } from "../src/clientip.ts";

const req = (headers: Record<string, string>, remote = "10.0.0.9") => ({ headers, socket: { remoteAddress: remote } }) as never;

test("without a trusted proxy the socket address is used and forwarded headers are ignored", () => {
  assert.equal(clientIp(req({ "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" }), false), "10.0.0.9");
});

test("behind a proxy the platform header wins over anything the client can set", () => {
  assert.equal(clientIp(req({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "9.9.9.9, 203.0.113.5" }), true), "203.0.113.5");
});

test("behind a proxy a spoofed leftmost x-forwarded-for entry is ignored", () => {
  assert.equal(clientIp(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }), true), "203.0.113.7");
});

test("behind a proxy with no headers it falls back to the socket", () => {
  assert.equal(clientIp(req({}), true), "10.0.0.9");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateAddress, probeSeller } from "../src/sellers.ts";

const refused = [
  "127.0.0.1", "10.1.2.3", "169.254.169.254", "172.16.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1",
  "::", "::1", "fd00::1", "fe80::1", "ff02::1",
  "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:0a00:0001", "0:0:0:0:0:ffff:7f00:1",
  "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b::10.0.0.1", "64:ff9b:1::1",
  "::7f00:1", "2002:7f00:1::", "2002:a9fe:a9fe::1", "2001:db8::1",
];
const allowed = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::1"];

test("private and metadata addresses are refused in every encoding", () => {
  for (const ip of refused) assert.equal(isPrivateAddress(ip), true, ip);
});

test("public addresses are allowed, including public ones wrapped in IPv6", () => {
  for (const ip of allowed) assert.equal(isPrivateAddress(ip), false, ip);
});

test("probeSeller refuses non-https, credentials and odd ports without connecting", async () => {
  assert.equal(await probeSeller("http://example.com", 500), false);
  assert.equal(await probeSeller("https://user:pw@example.com", 500), false);
  assert.equal(await probeSeller("https://example.com:8443", 500), false);
});

test("probeSeller will not connect to a literal private address", async () => {
  assert.equal(await probeSeller("https://127.0.0.1", 800), false);
  assert.equal(await probeSeller("https://[::ffff:7f00:1]", 800), false);
});

test("callSellerSafe refuses a literal private host without connecting", async () => {
  const { callSellerSafe } = await import("../src/sellers.ts");
  const r = await callSellerSafe("https://[::ffff:a9fe:a9fe]/", {}, 800);
  assert.equal(r.kind, "error");
  const r2 = await callSellerSafe("https://169.254.169.254/", {}, 800);
  assert.equal(r2.kind, "error");
});

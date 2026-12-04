import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, PublicClient } from "viem";
import { register, registrationMessage, loadRegistered } from "../src/register.ts";
import { isPrivateAddress, checkSellerUrl } from "../src/sellers.ts";
import type { ListingRegistry } from "../src/listings.ts";
import { Store } from "../src/store.ts";

const FACTORY = "0x9fF69E75CE02389d25337cc97D49acc15b982ce3" as Address;
const RELAYER = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0" as Address;
const LISTING = "0x1111111111111111111111111111111111111111" as Address;
const seller = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());

function chainWith(over: { gateway?: Address; made?: Address[]; sellerOf?: Address } = {}): PublicClient {
  return {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === "seller") return over.sellerOf ?? seller.address;
      if (functionName === "gateway") return over.gateway ?? RELAYER;
      if (functionName === "listingsOf") return over.made ?? [LISTING];
      throw new Error("unexpected " + functionName);
    },
  } as unknown as PublicClient;
}

const base = () => ({
  listing: LISTING,
  id: "weather-now",
  description: "Current weather for a city, with a timing guarantee",
  sellerUrl: "https://weather.example.com/answer",
  inputRules: [{ field: "city", kind: "text" as const, maxLength: 60 }],
  responseFields: ["city", "tempC"],
  timeoutMs: 8000,
});

async function signed(over: Partial<ReturnType<typeof base>> = {}, signer = seller) {
  const r = { ...base(), ...over };
  const signature = await signer.signMessage({ message: registrationMessage(44005, r) });
  return { ...r, signature };
}

function deps(registry: ListingRegistry = {}, chain = chainWith(), factory: Address | null = FACTORY) {
  return { registry, store: new Store(":memory:"), publicClient: chain, chainId: 44005, factory: factory ?? undefined, relayer: RELAYER, urlCheck: async () => null };
}

test("a seller who owns a factory listing can register it", async () => {
  const d = deps();
  const r = await register(d, await signed());
  assert.equal(r.status, 200);
  assert.equal(d.registry["weather-now"]?.registered, true);
  assert.equal(d.registry["weather-now"]?.address, LISTING);
  // survives a restart
  const fresh: ListingRegistry = {};
  assert.equal(await loadRegistered(d.store, fresh), 1);
  assert.equal(fresh["weather-now"]?.sellerUrl, "https://weather.example.com/answer");
});

test("a signature from anyone but the on-chain seller is refused", async () => {
  const r = await register(deps(), await signed({}, stranger));
  assert.equal(r.status, 401);
});

test("a signature over different terms is refused", async () => {
  const good = await signed();
  const r = await register(deps(), { ...good, sellerUrl: "https://evil.example.com/answer" });
  assert.equal(r.status, 401);
});

test("a listing the factory did not make is refused", async () => {
  const r = await register(deps({}, chainWith({ made: [] })), await signed());
  assert.equal(r.status, 400);
  assert.match(String(r.body.error), /not made by the Tach factory/);
});

test("a listing that names another gateway is refused", async () => {
  const other = "0x2222222222222222222222222222222222222222" as Address;
  const r = await register(deps({}, chainWith({ gateway: other })), await signed());
  assert.equal(r.status, 400);
  assert.match(String(r.body.error), /not this one/);
});

test("registration is off without a factory", async () => {
  const r = await register(deps({}, chainWith(), null), await signed());
  assert.equal(r.status, 503);
});

test("built-in ids and taken ids are refused", async () => {
  assert.equal((await register(deps(), await signed({ id: "atlas" }))).status, 400);
  const registry: ListingRegistry = {
    "weather-now": { id: "weather-now", address: "0x3333333333333333333333333333333333333333", description: "x", inputRules: [], responseFields: ["a"], sellerUrl: "https://a.example", sellerTimeoutMs: 1000, registered: true },
  };
  assert.equal((await register(deps(registry), await signed())).status, 409);
});

test("registering the same listing again replaces its terms", async () => {
  const d = deps();
  await register(d, await signed());
  const r = await register(d, await signed({ description: "Weather, updated terms here" }));
  assert.equal(r.status, 200);
  assert.equal(r.body.replaced, true);
  assert.equal(d.registry["weather-now"]?.description, "Weather, updated terms here");
});

test("bad shapes are refused with a plain reason", async () => {
  const d = deps();
  for (const bad of [
    { id: "A" },
    { description: "x" },
    { inputRules: [] },
    { inputRules: [{ field: "q", kind: "text", maxLength: 99999 }] },
    { inputRules: [{ field: "q", kind: "sql" }] },
    { responseFields: [] },
    { responseFields: ["a b"] },
    { timeoutMs: 100 },
  ]) {
    const r = await register(d, { ...(await signed()), ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
});

test("private and internal addresses are recognised", () => {
  for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("seller URLs must be https, public and plain", async () => {
  assert.match(String(await checkSellerUrl("http://example.com/x")), /https/);
  assert.match(String(await checkSellerUrl("https://127.0.0.1/x")), /private/);
  assert.match(String(await checkSellerUrl("https://user:pw@example.com/x")), /username/);
  assert.match(String(await checkSellerUrl("https://example.com:8443/x")), /port/);
  assert.match(String(await checkSellerUrl("not a url")), /valid/);
  assert.match(String(await checkSellerUrl("https://localhost/x")), /private|resolve/);
});

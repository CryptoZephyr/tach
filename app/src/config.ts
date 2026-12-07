import { defineChain, type Address } from "viem";

export const GATEWAY = (import.meta.env.VITE_GATEWAY_URL as string | undefined) ?? "https://tach-gateway.onrender.com";
export const EXPLORER = "https://explorer-test.qday.info";

export const aevum = defineChain({
  id: 44005,
  name: "Aevum testnet",
  nativeCurrency: { name: "Aevum", symbol: "AEV", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Blockscout", url: EXPLORER } },
});

export const TOKEN: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const FACTORY: Address = "0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C";
export const GATEWAY_WALLET: Address = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0";

export type ListingMeta = {
  id: string;
  name: string;
  address: Address;
  line: string;
  guarantee: string[];
  notGuaranteed: string;
  /// One plain phrase for what the gateway actually checks. Shown on every card so no listing looks safer than it is.
  check: string;
  input: string;
  /// Present for listings that registered themselves. The built-in three use the page's own hints.
  fields?: { field: string; kind: "txHash" | "pair" | "text"; maxLength?: number }[];
  registered?: boolean;
};

export const LISTINGS: ListingMeta[] = [
  {
    id: "atlas", name: "Atlas", address: "0x67f73d1fCdbE4539B8560079B08A6AfDD55Bb53A",
    line: "Explains an Aevum transaction, checked against the chain.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present", "The transaction facts match the chain"],
    notGuaranteed: "Anything outside the transaction facts the gateway can check.",
    check: "On time, and checked against the chain",
    input: "A transaction hash",
  },
  {
    id: "lumen", name: "Lumen", address: "0xa1c2Ec201127E49a02A1a8A333C702c7D224Ab9a",
    line: "A model reply to a short prompt, through SERV.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present"],
    notGuaranteed: "Answer quality. A late or malformed reply is refunded. A wrong or weak reply is not.",
    check: "On time only",
    input: "A prompt of up to 2000 characters",
  },
  {
    id: "fx", name: "FX", address: "0x5335aa5e0923e45D60eD6FB712417EEC53535fB5",
    line: "The ECB reference exchange rate, through Frankfurter.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present"],
    notGuaranteed: "The rate itself. It is not checked against the chain.",
    check: "On time only",
    input: "A currency pair such as USD/EUR",
  },
  {
    id: "brief", name: "Brief", address: "0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610",
    line: "A one-line exchange-rate brief from an agent that buys the rate through Tach itself.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present", "If Brief's own supplier is late, Brief is paid back and you are refunded"],
    notGuaranteed: "The rate itself. It comes from the FX listing and is not checked against the chain.",
    check: "On time, and its supplier is held to a promise too",
    input: "A currency pair such as USD/EUR",
  },
];
export const byId = (id: string) => LISTINGS.find((l) => l.id === id);

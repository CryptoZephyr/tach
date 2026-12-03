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
export const FACTORY: Address = "0x9fF69E75CE02389d25337cc97D49acc15b982ce3";
export const GATEWAY_WALLET: Address = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0";

export type ListingMeta = {
  id: "atlas" | "lumen" | "fx";
  name: string;
  address: Address;
  line: string;
  guarantee: string[];
  notGuaranteed: string;
  input: string;
};

export const LISTINGS: ListingMeta[] = [
  {
    id: "atlas", name: "Atlas", address: "0x8289b94d31c6067a17c9c45ff5066194ef34ba78",
    line: "Explains an Aevum transaction, checked against the chain.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present", "The transaction facts match the chain"],
    notGuaranteed: "Anything outside the transaction facts the gateway can check.",
    input: "A transaction hash",
  },
  {
    id: "lumen", name: "Lumen", address: "0xdf0d3ef4d3e99b813940a5fcf31dc02e21f1dd1a",
    line: "A model reply to a short prompt, through SERV.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present"],
    notGuaranteed: "Answer quality. A late or malformed reply is refunded. A wrong or weak reply is not.",
    input: "A prompt of up to 2000 characters",
  },
  {
    id: "fx", name: "FX", address: "0xA683eda291282A45374Bd40934A2FFf0105096f8",
    line: "The ECB reference exchange rate, through Frankfurter.",
    guarantee: ["Answer arrives within the promise", "Every promised field is present"],
    notGuaranteed: "The rate itself. It is not checked against the chain.",
    input: "A currency pair such as USD/EUR",
  },
];
export const byId = (id: string) => LISTINGS.find((l) => l.id === id);

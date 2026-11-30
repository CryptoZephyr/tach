import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, hexToBytes, verifyMessage, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/// Each batch root gets two signatures: ECDSA from the gateway key, and ML-DSA-65 (post-quantum) from a separate seed.
/// A stamp stays valid if either scheme is broken later, as long as the other holds.
export function makeRootSigner(args: { gatewayKey: Hex; mldsaSeed: Hex }) {
  const account = privateKeyToAccount(args.gatewayKey);
  const keys = ml_dsa65.keygen(hexToBytes(args.mldsaSeed));
  return {
    address: account.address,
    mldsaPublicKey: bytesToHex(keys.publicKey),
    sign: async (root: Hex): Promise<Record<string, string>> => ({
      ecdsa: await account.signMessage({ message: { raw: root } }),
      mldsa65: bytesToHex(ml_dsa65.sign(hexToBytes(root), keys.secretKey)),
      mldsa65PublicKey: bytesToHex(keys.publicKey),
    }),
  };
}

export async function verifyRootSignatures(root: Hex, sigs: Record<string, string>, gatewayAddress: Address): Promise<boolean> {
  const ecdsaOk = await verifyMessage({ address: gatewayAddress, message: { raw: root }, signature: sigs.ecdsa as Hex });
  const mldsaOk = ml_dsa65.verify(hexToBytes(sigs.mldsa65 as Hex), hexToBytes(root), hexToBytes(sigs.mldsa65PublicKey as Hex));
  return ecdsaOk && mldsaOk;
}

/// Live S10 verifier on Aevum testnet (MLDSAVerifier, verified on the explorer). Reading it costs no gas.
export const MLDSA_VERIFIER = "0x09e07f66a47e7f265e547a0958cb3a6f80f15704" as Address;
const VERIFIER_ABI = [
  {
    type: "function",
    name: "verify",
    stateMutability: "view",
    inputs: [
      { name: "set", type: "uint8" },
      { name: "publicKey", type: "bytes" },
      { name: "message", type: "bytes" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/// Checks the ML-DSA-65 signature of a batch root on chain. In this verifier's enum, parameter set 1 is ML-DSA-65
/// (checked: a noble-signed 3309-byte signature verifies under set 1 and fails under set 2).
export async function verifyMldsaOnChain(
  publicClient: { readContract: (p: any) => Promise<unknown> },
  verifier: Address,
  root: Hex,
  sigs: Record<string, string>,
): Promise<boolean> {
  return (await publicClient.readContract({
    address: verifier,
    abi: VERIFIER_ABI,
    functionName: "verify",
    args: [1, sigs.mldsa65PublicKey, root, sigs.mldsa65],
  })) as boolean;
}

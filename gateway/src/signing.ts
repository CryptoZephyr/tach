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

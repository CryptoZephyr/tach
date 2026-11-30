import { concat, keccak256, type Hex } from "viem";

/// Sorted-pair Merkle tree, the same rule as OpenZeppelin MerkleProof, which CallGuarantee verifies with.
/// An unpaired node is promoted to the next level with no sibling, so its proof is shorter.
export type Tree = { root: Hex; proofs: Hex[][] };

function hashPair(a: Hex, b: Hex): Hex {
  const [lo, hi] = BigInt(a) <= BigInt(b) ? [a, b] : [b, a];
  return keccak256(concat([lo, hi]));
}

export function buildTree(leaves: Hex[]): Tree {
  if (leaves.length === 0) throw new Error("cannot build a tree with no leaves");
  const proofs: Hex[][] = leaves.map(() => []);
  let level: { hash: Hex; members: number[] }[] = leaves.map((hash, i) => ({ hash, members: [i] }));

  while (level.length > 1) {
    const next: { hash: Hex; members: number[] }[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        const a = level[i];
        const b = level[i + 1];
        for (const m of a.members) proofs[m].push(b.hash);
        for (const m of b.members) proofs[m].push(a.hash);
        next.push({ hash: hashPair(a.hash, b.hash), members: [...a.members, ...b.members] });
      } else {
        next.push(level[i]);
      }
    }
    level = next;
  }
  return { root: level[0].hash, proofs };
}

export function verifyProof(leaf: Hex, proof: Hex[], root: Hex): boolean {
  let h = leaf;
  for (const p of proof) h = hashPair(h, p);
  return h === root;
}

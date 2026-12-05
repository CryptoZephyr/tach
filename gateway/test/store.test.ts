import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool, PoolClient } from "pg";
import { PostgresDb, Store } from "../src/store.ts";

// A fake pool that hands out distinct clients and records which client ran which statement.
function fakePool() {
  const log: { client: number; sql: string }[] = [];
  let next = 0;
  const pool = {
    async connect() {
      const id = next++;
      return {
        async query(sql: string) {
          await new Promise((r) => setTimeout(r, Math.random() * 3));
          log.push({ client: id, sql });
          return { rows: [], rowCount: 0 };
        },
        release() {},
      } as unknown as PoolClient;
    },
    async query(sql: string) {
      log.push({ client: -1, sql });
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  return { pool, log };
}

test("postgres: concurrent transactions each stay on their own connection", async () => {
  const { pool, log } = fakePool();
  const db = new PostgresDb(pool);
  await Promise.all(
    [0, 1, 2, 3, 4, 5].map((n) =>
      db.transaction(async (tx) => {
        for (let i = 0; i < 4; i++) await tx.prepare(`UPDATE t SET v = ${n} WHERE i = ${i}`).run();
      }),
    ),
  );
  const byClient = new Map<number, string[]>();
  for (const l of log) byClient.set(l.client, [...(byClient.get(l.client) ?? []), l.sql]);
  assert.equal(byClient.size, 6);
  for (const stmts of byClient.values()) {
    assert.equal(stmts[0], "BEGIN");
    assert.equal(stmts.at(-1), "COMMIT");
    const owners = new Set(stmts.filter((s) => s.startsWith("UPDATE")).map((s) => s.match(/v = (\d)/)![1]));
    assert.equal(owners.size, 1, "a transaction ran another transaction's statement");
  }
});

test("postgres: a failing transaction rolls back and does not touch the others", async () => {
  const { pool, log } = fakePool();
  const db = new PostgresDb(pool);
  const results = await Promise.allSettled([
    db.transaction(async () => {
      throw new Error("boom");
    }),
    db.transaction(async (tx) => {
      await tx.prepare("UPDATE t SET v = 1").run();
    }),
  ]);
  assert.equal(results[0].status, "rejected");
  assert.equal(results[1].status, "fulfilled");
  assert.ok(log.some((l) => l.sql === "ROLLBACK"));
  assert.ok(log.some((l) => l.sql === "COMMIT"));
});

test("sqlite: transactions are serialized, rollback undoes writes, commit keeps them", async () => {
  const store = new Store(":memory:");
  await store.ready;
  const db = store.db;
  await db.exec("CREATE TABLE IF NOT EXISTS t (k TEXT PRIMARY KEY, v INTEGER)");
  const bad = db.transaction(async (tx) => {
    await tx.prepare("INSERT INTO t (k, v) VALUES (?, ?)").run("bad", 1);
    await new Promise((r) => setTimeout(r, 5));
    throw new Error("nope");
  });
  const good = db.transaction(async (tx) => {
    await tx.prepare("INSERT INTO t (k, v) VALUES (?, ?)").run("good", 2);
  });
  await assert.rejects(bad);
  await good;
  const rows = (await db.prepare("SELECT k FROM t ORDER BY k").all()) as { k: string }[];
  assert.deepEqual(rows.map((r) => r.k), ["good"]);
  store.close();
});

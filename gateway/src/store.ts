import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Pool, type PoolClient } from "pg";

// A connection string that names a real database (Neon's DATABASE_URL) is
// treated as a remote Postgres store; anything else is a local SQLite file.
const PG_URL = /^postgres(?:ql)?:\/\//i;

export type TicketStage = "quoted" | "bought" | "request_stamped" | "delivered" | "failed";

function toPostgresSql(sql: string): string {
  // The app/test SQL uses SQLite positional placeholders; Postgres expects $1..
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

export interface Statement {
  run(...params: unknown[]): Promise<{ rowCount: number }>;
  get(...params: unknown[]): Promise<Record<string, unknown> | undefined>;
  all(...params: unknown[]): Promise<Record<string, unknown>[]>;
}

export interface StoreDb {
  prepare(sql: string): Statement;
  exec(sql: string): Promise<void>;
  /// Runs fn inside one transaction. The StoreDb handed to fn is bound to that transaction alone,
  /// so concurrent callers never share its statements. Commits on return, rolls back on throw.
  transaction<T>(fn: (tx: StoreDb) => Promise<T>): Promise<T>;
}

function splitStatements(sql: string): string[] {
  return sql.split(";").filter((s) => s.trim().length > 0);
}

const TICKETS_SCHEMA = `
CREATE TABLE IF NOT EXISTS tickets (
  ticket_id TEXT NOT NULL,
  listing TEXT NOT NULL,
  listing_address TEXT NOT NULL,
  agent TEXT NOT NULL,
  input_json TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT,
  response_hash TEXT,
  price TEXT NOT NULL,
  promise_blocks BIGINT NOT NULL,
  quote_expires_at INTEGER NOT NULL,
  stage TEXT NOT NULL,
  failure TEXT,
  buy_tx TEXT,
  expires_block INTEGER,
  request_root TEXT,
  request_block INTEGER,
  request_proof TEXT,
  delivery_root TEXT,
  delivery_block INTEGER,
  delivery_proof TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_leaves (
  listing_address TEXT NOT NULL,
  kind TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  leaf TEXT NOT NULL,
  PRIMARY KEY (kind, ticket_id)
);
CREATE TABLE IF NOT EXISTS batches (
  id SERIAL PRIMARY KEY,
  listing_address TEXT NOT NULL,
  kind TEXT NOT NULL,
  root TEXT NOT NULL,
  leaves_json TEXT NOT NULL,
  anchor_tx TEXT,
  anchored_block INTEGER,
  signatures_json TEXT,
  created_at BIGINT NOT NULL,
  UNIQUE (listing_address, kind, root)
);
CREATE TABLE IF NOT EXISTS rate_hits (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS registered_listings (
  listing_address TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  seller TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS faucet_claims (
  address TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  at BIGINT NOT NULL,
  tx TEXT
);
`;

class StatementWrapper implements Statement {
  constructor(private readonly stmt: ReturnType<DatabaseSync["prepare"]>) {}

  run(...params: SQLInputValue[]): Promise<{ rowCount: number }> {
    const info = this.stmt.run(...params);
    return Promise.resolve({ rowCount: Number(info.changes) });
  }

  get(...params: SQLInputValue[]): Promise<Record<string, unknown> | undefined> {
    return Promise.resolve(this.stmt.get(...params) as Record<string, unknown>);
  }

  all(...params: SQLInputValue[]): Promise<Record<string, unknown>[]> {
    return Promise.resolve(this.stmt.all(...params) as Record<string, unknown>[]);
  }
}

class SqliteDb implements StoreDb {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec("PRAGMA journal_mode = WAL;");
  }

  prepare(sql: string): Statement {
    return new StatementWrapper(this.db.prepare(sql));
  }

  async exec(sql: string): Promise<void> {
    return Promise.resolve(this.db.exec(sql));
  }

  // One SQLite connection, so transactions run one at a time.
  private queue: Promise<unknown> = Promise.resolve();

  transaction<T>(fn: (tx: StoreDb) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.db.exec("BEGIN");
      try {
        const out = await fn(this);
        this.db.exec("COMMIT");
        return out;
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

class PostgresStatement implements Statement {
  constructor(private readonly text: string, private readonly conn: Pool | PoolClient) {}

  async run(...params: unknown[]): Promise<{ rowCount: number }> {
    const res = await this.conn.query(this.text, params);
    return { rowCount: Number(res.rowCount ?? 0) };
  }

  async get(...params: unknown[]): Promise<Record<string, unknown> | undefined> {
    const res = await this.conn.query(this.text, params);
    return res.rows[0] as Record<string, unknown>;
  }

  async all(...params: unknown[]): Promise<Record<string, unknown>[]> {
    const res = await this.conn.query(this.text, params);
    return res.rows as Record<string, unknown>[];
  }
}

/// A StoreDb bound to one pooled connection for the length of a single transaction.
class PostgresTx implements StoreDb {
  constructor(private readonly client: PoolClient) {}

  prepare(sql: string): Statement {
    return new PostgresStatement(toPostgresSql(sql), this.client);
  }

  async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }

  transaction<T>(fn: (tx: StoreDb) => Promise<T>): Promise<T> {
    // Already inside a transaction: join it.
    return fn(this);
  }
}

export class PostgresDb implements StoreDb {
  constructor(private readonly pool: Pool) {}

  prepare(sql: string): Statement {
    return new PostgresStatement(toPostgresSql(sql), this.pool);
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: StoreDb) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      try {
        const out = await fn(new PostgresTx(client));
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      }
    } finally {
      client.release();
    }
  }

  close(): void {
    void this.pool.end();
  }
}

export class Store {
  readonly db: StoreDb;
  private sqlite?: DatabaseSync;
  private postgres?: PostgresDb;

  readonly ready: Promise<void>;

  constructor(source: string) {
    if (PG_URL.test(source)) {
      this.postgres = new PostgresDb(new Pool({ connectionString: source, max: 25 }));
      this.db = this.postgres;
      // Postgres schema creation is async. Callers await `ready` before serving traffic.
      this.ready = this.createTables();
    } else {
      this.sqlite = new DatabaseSync(source);
      this.sqlite.exec("PRAGMA journal_mode = WAL;");
      this.db = new SqliteDb(this.sqlite);
      // Run synchronously so the schema exists before any caller prepares a statement,
      // and so a close() right after construction cannot race a pending CREATE.
      for (const stmt of splitStatements(TICKETS_SCHEMA)) {
        this.sqlite.exec(stmt);
      }
      this.ready = Promise.resolve();
    }
  }

  private async createTables(): Promise<void> {
    for (const stmt of splitStatements(TICKETS_SCHEMA)) {
      await this.db.exec(stmt);
    }
  }

  close(): void {
    if (this.sqlite) {
      this.sqlite.close();
    }
    if (this.postgres) {
      this.postgres.close();
    }
  }
}

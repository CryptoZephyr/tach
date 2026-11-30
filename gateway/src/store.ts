import { DatabaseSync } from "node:sqlite";

/// SQLite holds every quote, ticket, pending leaf, anchored batch and proof, so a restart loses nothing.
export type TicketStage = "quoted" | "bought" | "request_stamped" | "delivered" | "failed";

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tickets (
        ticket_id TEXT PRIMARY KEY,
        listing TEXT NOT NULL,
        listing_address TEXT NOT NULL,
        agent TEXT NOT NULL,
        input_json TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response_json TEXT,
        response_hash TEXT,
        price TEXT NOT NULL,
        promise_blocks INTEGER NOT NULL,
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
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending_leaves (
        listing_address TEXT NOT NULL,
        kind TEXT NOT NULL,
        ticket_id TEXT NOT NULL,
        leaf TEXT NOT NULL,
        PRIMARY KEY (kind, ticket_id)
      );
      CREATE TABLE IF NOT EXISTS batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        listing_address TEXT NOT NULL,
        kind TEXT NOT NULL,
        root TEXT NOT NULL,
        leaves_json TEXT NOT NULL,
        anchor_tx TEXT,
        anchored_block INTEGER,
        signatures_json TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (listing_address, kind, root)
      );
      CREATE TABLE IF NOT EXISTS rate_hits (
        key TEXT NOT NULL,
        at INTEGER NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }
}

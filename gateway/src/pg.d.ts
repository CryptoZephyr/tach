// The installed pg (v8) build ships no .d.ts; declare only what the gateway uses.
declare module "pg" {
  export interface PoolConfig {
    connectionString?: string;
    max?: number;
    [key: string]: unknown;
  }

  export class Pool {
    constructor(config?: PoolConfig);
    query(text: string, params?: unknown[]): Promise<QueryResult>;
    end(): Promise<void>;
  }

  export interface QueryResult {
    rowCount: number | null;
    rows: unknown[];
  }
}

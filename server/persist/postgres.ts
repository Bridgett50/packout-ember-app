// Hosted Postgres client for ClaimStore. The connection string comes from
// PACKOUT_DATABASE_URL in the process environment. The URL is never logged
// and is never read from a committed file. This module does not create a
// Render service, database, cron, or disk.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SqlClient } from "./store.ts";

const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), "schema.sql");

function redact(text: string, url: string): string {
  return url ? text.split(url).join("PACKOUT_DATABASE_URL") : text;
}

export async function connectPostgres(url: string): Promise<SqlClient> {
  if (!url.trim()) throw new Error("Refused: a PACKOUT_DATABASE_URL is required for the postgres store.");
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 2 });
  const client: SqlClient = {
    query: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => {
      try {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[] };
      } catch (e) {
        const message = redact(e instanceof Error ? e.message : String(e), url);
        throw new Error(message);
      }
    },
    close: async () => {
      await pool.end();
    },
  };
  try {
    const schema = readFileSync(SCHEMA_PATH, "utf8");
    await pool.query(schema);
  } catch (e) {
    await pool.end().catch(() => undefined);
    const message = redact(e instanceof Error ? e.message : String(e), url);
    throw new Error(message);
  }
  return client;
}

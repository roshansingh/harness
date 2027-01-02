// Connects to Postgres, and brings its tables up to date.
import { readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";

export type Db = postgres.Sql;

const FOLDER = new URL("../db/", import.meta.url);

export async function openDb(url: string): Promise<Db> {
  const sql = postgres(url, { onnotice: () => {} });
  try {
    await migrate(sql);
    return sql;
  } catch (error) {
    await sql.end();
    if ((error as { code?: string }).code !== "ECONNREFUSED") throw error;
    throw new Error("Can't reach the database. Start it with `npm run db`, and check DATABASE_URL in .env");
  }
}

// Runs each file in db/ once, in order. To change a table later, add a new file rather than editing
// an old one, because the old one has already run.
export async function migrate(sql: Db): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(1)`; // in case the agent and the viewer start together
    await tx`create table if not exists migrations (name text primary key)`;
    const done = new Set((await tx`select name from migrations`).map((row) => row.name));

    for (const name of readdirSync(FOLDER).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      await tx.unsafe(readFileSync(new URL(name, FOLDER), "utf8"));
      await tx`insert into migrations (name) values (${name})`;
    }
  });
}

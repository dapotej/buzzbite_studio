import "server-only";
import { neon } from "@neondatabase/serverless";

// App-wide settings kept in the database (not per workspace).
const sql = () => neon(process.env.DATABASE_URL!);

export async function getSetting<T>(key: string): Promise<T | null> {
  const rows = await sql()`select value from app_settings where key = ${key}`;
  return rows[0] ? (rows[0].value as T) : null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await sql()`insert into app_settings (key, value, updated_at) values (${key}, ${JSON.stringify(value)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

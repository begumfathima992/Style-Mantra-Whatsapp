import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * This Supabase project is shared with another shop that owns `public`.
 * Every Style Mantra table/function lives in the `style_mantra` schema, so every client
 * MUST be created with `db: { schema: DB_SCHEMA }`.
 *
 * SUPABASE_DB_SCHEMA is inlined at build time (next.config.ts) so the browser client gets it
 * too. The migrations create exactly `style_mantra`, so any other value is rejected.
 */
export const DB_SCHEMA = (process.env.SUPABASE_DB_SCHEMA || "style_mantra") as "style_mantra";
if (DB_SCHEMA !== "style_mantra") {
  throw new Error(`SUPABASE_DB_SCHEMA must be "style_mantra" (got "${DB_SCHEMA}")`);
}

/** Our Storage bucket. Never read or write any other bucket in this project. */
export const PRODUCT_BUCKET = "style-mantra-products";

/** A Supabase client bound to the style_mantra schema. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = SupabaseClient<any, "style_mantra">;

export const dbOptions = { db: { schema: DB_SCHEMA } } as const;

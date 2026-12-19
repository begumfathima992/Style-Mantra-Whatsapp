"use client";
import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "../public-env";
import { DB_SCHEMA } from "../db";

export function supabaseBrowser() {
  return createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, { db: { schema: DB_SCHEMA } });
}

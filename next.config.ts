import type { NextConfig } from "next";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : "localhost";

// Every Style Mantra object lives in this schema (the Supabase project is shared).
// Inlined below so the browser Supabase client gets it too.
const dbSchema = process.env.SUPABASE_DB_SCHEMA || "style_mantra";
if (dbSchema !== "style_mantra") throw new Error(`SUPABASE_DB_SCHEMA must be "style_mantra" (got "${dbSchema}")`);

const nextConfig: NextConfig = {
  env: { SUPABASE_DB_SCHEMA: dbSchema },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: supabaseHost, pathname: "/storage/v1/object/public/**" },
      { protocol: "http", hostname: "127.0.0.1", pathname: "/storage/v1/object/public/**" },
      { protocol: "https", hostname: "picsum.photos" }, // seed placeholder photos only
      { protocol: "https", hostname: "fastly.picsum.photos" },
    ],
  },
  experimental: { serverActions: { bodySizeLimit: "12mb" } }, // photo uploads
};

export default nextConfig;

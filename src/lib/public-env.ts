/** Values safe to use in the browser (inlined at build time). */
export const publicEnv = {
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  whatsappNumber: (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, ""),
  shopName: process.env.NEXT_PUBLIC_SHOP_NAME ?? "Style Mantra",
  shopAddress: process.env.NEXT_PUBLIC_SHOP_ADDRESS ?? "Ilford Lane, London",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
};

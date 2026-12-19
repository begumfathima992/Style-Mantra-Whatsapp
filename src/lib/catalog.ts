import "server-only";
import type { Db } from "./db";
import { env } from "./env";
import { productUrl } from "./links";
import { whatsapp } from "./whatsapp";
import { available, type ProductWithVariants } from "./types";

/** Push a product to the Meta catalogue linked to the WhatsApp number. Never throws: records the error on the product. */
export async function syncProductToCatalog(db: Db, productId: string): Promise<{ ok: boolean; error?: string }> {
  const { data: product, error } = await db.from("products").select("*, variants(*)").eq("id", productId).single<ProductWithVariants>();
  if (error) return { ok: false, error: error.message };
  if (!env().META_CATALOG_ID && env().WHATSAPP_MODE !== "mock") return { ok: false, error: "META_CATALOG_ID not set — skipped" };
  if (!product.images[0]) return { ok: false, error: "Add a photo before syncing to the catalogue" };

  try {
    const { retailerId } = await whatsapp().upsertCatalogItem({
      retailerId: product.code,
      title: product.name,
      description: product.description,
      pricePence: product.price_pence,
      imageUrl: product.images[0],
      additionalImageUrls: product.images.slice(1),
      link: productUrl(product.code, "wa_catalog"),
      inStock: product.active && product.variants.some((v) => available(v) > 0),
      category: product.category,
    });
    await db.from("products").update({ wa_catalog_id: retailerId, wa_synced_at: new Date().toISOString(), wa_sync_error: null }).eq("id", productId);
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message;
    await db.from("products").update({ wa_sync_error: msg }).eq("id", productId);
    return { ok: false, error: msg };
  }
}

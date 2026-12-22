import { notFound } from "next/navigation";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { ProductWithVariants } from "@/lib/types";
import { ProductForm } from "../ProductForm";
import { resyncCatalog, sendNextBatch, sendTestToMe } from "../actions";
import { productBatchStats, SupabaseBatchStore } from "@/lib/queue/batches";
import { batchConfig } from "@/lib/queue/run";
import { isQuietHours } from "@/lib/queue/process";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { WhatsAppActions } from "./WhatsAppActions";

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, staff } = await requireStaff();
  const { data } = await supabase.from("products").select("*, variants(*)").eq("id", id).maybeSingle();
  if (!data) notFound();
  const product = data as ProductWithVariants;
  product.variants.sort((a, b) => a.size.localeCompare(b.size, "en", { numeric: true }));
  const canMessage = product.active && product.images.length > 0;
  const stats = canMessage ? await productBatchStats(new SupabaseBatchStore(supabaseAdmin()), product.id, batchConfig()) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">
          <span className="font-mono text-gray-500">{product.code}</span> {product.name}
        </h1>
        {product.active && (
          <Link href={`/p/${product.code}?ref=admin`} target="_blank" className="btn-ghost btn-sm">View in shop ↗</Link>
        )}
      </div>
      <div className="card text-sm">
        <p className="font-medium">WhatsApp catalogue</p>
        {product.wa_sync_error ? (
          <p className="text-amber-700">Last sync failed: {product.wa_sync_error}</p>
        ) : product.wa_synced_at ? (
          <p className="text-gray-600">Synced {formatDateTime(product.wa_synced_at)}</p>
        ) : (
          <p className="text-gray-600">Not synced yet (syncs when published).</p>
        )}
        {product.active && (
          <form action={resyncCatalog.bind(null, product.id)}>
            <button className="mt-2 text-brand-700 underline">Sync now</button>
          </form>
        )}
      </div>
      <ProductForm product={product} />
      {canMessage && stats && (
        <WhatsAppActions
          code={product.code}
          sendTest={sendTestToMe.bind(null, product.id)}
          sendBatch={staff.role === "owner" ? sendNextBatch.bind(null, product.id) : undefined}
          stats={stats}
          quietHours={isQuietHours(new Date())}
        />
      )}
    </div>
  );
}

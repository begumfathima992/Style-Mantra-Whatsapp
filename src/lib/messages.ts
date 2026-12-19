import { formatPence } from "./format";
import { firstName, type TemplateName, type TemplateParams } from "./whatsapp/templates";
import type { Customer, Order, Product } from "./types";

/** Params for the new_arrival template: one product, or a combined send of several. */
export function newArrivalParams(
  customer: Pick<Customer, "name">,
  products: Pick<Product, "code" | "name" | "price_pence" | "images">[],
  forDate: string,
): TemplateParams<"new_arrival"> {
  if (products.length === 0) throw new Error("No products");
  const first = products[0]!;
  const ref = `wa_na_${forDate.replaceAll("-", "")}`;
  if (products.length === 1) {
    return {
      name: firstName(customer.name),
      product: `${first.name} (${first.code})`,
      price: formatPence(first.price_pence),
      header_image: first.images[0]!,
      url_suffix: `p/${first.code}?ref=${ref}`,
      reserve_payload: `RESERVE:${first.code}`,
    };
  }
  const names = products.map((p) => p.name);
  const list = names.length <= 3 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  return {
    name: firstName(customer.name),
    product: `${products.length} new pieces: ${list}`,
    price: `from ${formatPence(Math.min(...products.map((p) => p.price_pence)))}`,
    header_image: first.images[0]!,
    url_suffix: `new/${forDate}?ref=${ref}`,
    reserve_payload: `RESERVE:${products.map((p) => p.code).join(",")}`.slice(0, 128),
  };
}

export function orderParams(
  template: Exclude<TemplateName, "new_arrival">,
  order: Pick<Order, "code" | "total_pence" | "fulfilment" | "tracking" | "address">,
  customer: Pick<Customer, "name">,
): Record<string, string> {
  const base = { name: firstName(customer.name), order_code: order.code };
  switch (template) {
    case "order_confirmed":
      return {
        ...base,
        total: formatPence(order.total_pence),
        fulfilment:
          order.fulfilment === "collect"
            ? "Collection from our Ilford Lane shop. We'll tell you when it's ready."
            : `Delivery to ${order.address?.postal_code ?? "your address"}. We'll send tracking when it's dispatched.`,
      };
    case "order_shipped":
      return { ...base, tracking: order.tracking?.trim() || "we'll share tracking shortly" };
    case "order_ready_v2":
    case "order_collected":
      return base;
  }
}

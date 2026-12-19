import { z } from "zod";
import type { TemplateComponent } from "./client";
import type { MessageKind, OrderStatus } from "../types";

/**
 * Runtime description of each approved template. Must match
 * templates/whatsapp/*.json (what was submitted to Meta).
 * Params are stored on the queue job and turned into components at send time.
 */
const text = z.string().min(1).max(1000);

export const TEMPLATE_PARAMS = {
  new_arrival: z.object({
    name: text,
    product: text,
    price: text,
    header_image: z.string().url(),
    url_suffix: z.string().min(1), // appended to https://<site>/ in the "Shop now" button
    reserve_payload: z.string().min(1).max(128),
  }),
  order_confirmed: z.object({ name: text, order_code: text, total: text, fulfilment: text }),
  order_ready_v2: z.object({ name: text, order_code: text }),
  order_shipped: z.object({ name: text, order_code: text, tracking: text }),
  order_collected: z.object({ name: text, order_code: text }),
} as const;

export type TemplateName = keyof typeof TEMPLATE_PARAMS;
export type TemplateParams<T extends TemplateName> = z.infer<(typeof TEMPLATE_PARAMS)[T]>;

export const TEMPLATE_KIND: Record<TemplateName, MessageKind> = {
  new_arrival: "marketing",
  order_confirmed: "utility",
  order_ready_v2: "utility",
  order_shipped: "utility",
  order_collected: "utility",
};

/** Which template (if any) goes out when an order moves to a status. */
export const STATUS_TEMPLATE: Partial<Record<OrderStatus, TemplateName>> = {
  paid: "order_confirmed",
  ready: "order_ready_v2",
  shipped: "order_shipped",
  collected: "order_collected",
};

export function isTemplateName(s: string): s is TemplateName {
  return s in TEMPLATE_PARAMS;
}

const bodyParams = (p: Record<string, string>, names: string[]): TemplateComponent => ({
  type: "body",
  parameters: names.map((n) => ({ type: "text", parameter_name: n, text: p[n]! })),
});

/** Validate params and build the Graph API `components` array. Throws on bad params. */
export function buildComponents(template: string, raw: unknown): TemplateComponent[] {
  if (!isTemplateName(template)) throw new Error(`Unknown template: ${template}`);
  const p = TEMPLATE_PARAMS[template].parse(raw) as Record<string, string>;
  switch (template) {
    case "new_arrival":
      return [
        { type: "header", parameters: [{ type: "image", image: { link: p.header_image! } }] },
        bodyParams(p, ["name", "product", "price"]),
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: p.url_suffix! }] },
        { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: p.reserve_payload! }] },
      ];
    case "order_confirmed":
      return [bodyParams(p, ["name", "order_code", "total", "fulfilment"])];
    case "order_shipped":
      return [bodyParams(p, ["name", "order_code", "tracking"])];
    case "order_ready_v2":
    case "order_collected":
      return [bodyParams(p, ["name", "order_code"])];
  }
}

/** WhatsApp rejects empty params and some whitespace; also keep names friendly. */
export function firstName(name: string | null | undefined): string {
  const n = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return n.length ? n.slice(0, 40) : "there";
}

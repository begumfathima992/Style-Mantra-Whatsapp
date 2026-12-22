/**
 * WhatsAppClient — the ONLY place that talks to Meta's Graph API.
 *
 * Staff chat handling: we plan for Meta "coexistence" (WhatsApp Business app +
 * Cloud API on the same number). Staff keep replying to customers in the
 * Business app on the shop phone; this API only sends templates and syncs
 * the catalogue. We never auto-reply (no bot).
 *
 * TODO(coexistence-fallback): if coexistence is not available for the shop's
 * number, the number can only be used by the API, so staff replies must go
 * through it. In that case: store inbound messages (already done in
 * /api/whatsapp/webhook -> inbound_messages), build out /admin/inbox to list
 * conversations, and use `sendText()` below to reply within the 24h window.
 */

export type TemplateComponent =
  | { type: "header"; parameters: Array<{ type: "image"; image: { link: string } } | { type: "text"; text: string }> }
  | { type: "body"; parameters: Array<{ type: "text"; text: string; parameter_name?: string }> }
  | { type: "button"; sub_type: "url"; index: string; parameters: Array<{ type: "text"; text: string }> }
  | { type: "button"; sub_type: "quick_reply"; index: string; parameters: Array<{ type: "payload"; payload: string }> };

export interface SendTemplateInput {
  to: string; // E.164
  template: string;
  language: string;
  components: TemplateComponent[];
}

export interface CatalogItem {
  retailerId: string; // our product code, e.g. SM-101
  title: string;
  description: string;
  pricePence: number;
  imageUrl: string;
  additionalImageUrls: string[];
  link: string;
  inStock: boolean;
  category: string;
}

export interface WhatsAppClient {
  /** `raw` is Meta's JSON response (Graph client only), for logging. */
  /** messageStatus: Meta's send-time status, e.g. "accepted" or "held_for_quality_assessment". */
  sendTemplate(input: SendTemplateInput): Promise<{ messageId: string; messageStatus?: string; raw?: unknown }>;
  /** Free-form text: only allowed inside the 24h customer-service window. */
  sendText(to: string, body: string): Promise<{ messageId: string }>;
  upsertCatalogItem(item: CatalogItem): Promise<{ retailerId: string }>;
  setCatalogItemAvailability(retailerId: string, inStock: boolean): Promise<void>;
}

/** Meta error codes worth retrying later (rate limits, transient errors). */
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

/** Meta errors meaning the parameters don't fit the template (e.g. named vs positional). */
const PARAM_MISMATCH_CODES = new Set([100, 132000, 132012]);

const hasNamedParams = (components: TemplateComponent[]) =>
  components.some((c) => c.type === "body" && c.parameters.some((p) => p.parameter_name));

/** Same components with body parameter names removed: Meta then matches them by position. */
export function toPositional(components: TemplateComponent[]): TemplateComponent[] {
  return components.map((c) =>
    c.type === "body" ? { ...c, parameters: c.parameters.map(({ parameter_name: _n, ...p }) => p) } : c,
  );
}

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly code: number | null,
    readonly retryable: boolean,
    readonly subcode: number | null = null,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }

  static fromResponse(status: number, body: unknown): WhatsAppApiError {
    const err = (body as { error?: { message?: string; code?: number; error_subcode?: number; error_data?: { details?: string } } })?.error;
    const code = typeof err?.code === "number" ? err.code : null;
    const subcode = typeof err?.error_subcode === "number" ? err.error_subcode : null;
    const msg = [err?.message ?? `HTTP ${status}`, err?.error_data?.details].filter(Boolean).join(" — ");
    const retryable = status >= 500 || status === 429 || (code !== null && RETRYABLE_CODES.has(code));
    return new WhatsAppApiError(`[${code ?? status}${subcode ? `/${subcode}` : ""}] ${msg}`, status, code, retryable, subcode);
  }
}

export interface GraphConfig {
  graphVersion: string;
  phoneNumberId: string;
  accessToken: string;
  catalogId: string;
  fetchImpl?: typeof fetch;
}

export class GraphWhatsAppClient implements WhatsAppClient {
  private readonly fetch: typeof fetch;
  constructor(private readonly cfg: GraphConfig) {
    this.fetch = cfg.fetchImpl ?? fetch;
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(`https://graph.facebook.com/${this.cfg.graphVersion}/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new WhatsAppApiError(`Network error: ${(e as Error).message}`, 0, null, true);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw WhatsAppApiError.fromResponse(res.status, json);
    return json as T;
  }

  /**
   * Sends with named body parameters (our templates use parameter_format NAMED). If Meta rejects
   * the parameters, retries once with positional ones. A rejected request sends nothing, so the
   * retry can't produce a duplicate.
   */
  async sendTemplate(input: SendTemplateInput) {
    try {
      return await this.postTemplate(input, input.components);
    } catch (e) {
      if (!(e instanceof WhatsAppApiError) || e.code === null || !PARAM_MISMATCH_CODES.has(e.code) || !hasNamedParams(input.components)) throw e;
      console.warn(`[whatsapp] ${input.template}: named parameters rejected (${e.message}); retrying positional`);
      return await this.postTemplate(input, toPositional(input.components));
    }
  }

  private async postTemplate(input: SendTemplateInput, components: TemplateComponent[]) {
    const json = await this.call<{ messages?: Array<{ id: string; message_status?: string }> }>(`${this.cfg.phoneNumberId}/messages`, {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to.replace(/^\+/, ""),
      type: "template",
      template: { name: input.template, language: { code: input.language }, components },
    });
    const id = json.messages?.[0]?.id;
    if (!id) throw new WhatsAppApiError("No message id in response", 200, null, false);
    return { messageId: id, messageStatus: json.messages?.[0]?.message_status, raw: json as unknown };
  }

  async sendText(to: string, body: string) {
    const json = await this.call<{ messages?: Array<{ id: string }> }>(`${this.cfg.phoneNumberId}/messages`, {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: to.replace(/^\+/, ""),
      type: "text",
      text: { body, preview_url: false },
    });
    const id = json.messages?.[0]?.id;
    if (!id) throw new WhatsAppApiError("No message id in response", 200, null, false);
    return { messageId: id };
  }

  async upsertCatalogItem(item: CatalogItem) {
    if (!this.cfg.catalogId) throw new WhatsAppApiError("META_CATALOG_ID not set", 0, null, false);
    const json = await this.call<{ validation_status?: Array<{ errors?: Array<{ message: string }> }> }>(
      `${this.cfg.catalogId}/items_batch`,
      {
        item_type: "PRODUCT_ITEM",
        allow_upsert: true,
        requests: [
          {
            method: "UPDATE",
            data: {
              id: item.retailerId,
              title: item.title,
              description: item.description || item.title,
              availability: item.inStock ? "in stock" : "out of stock",
              condition: "new",
              price: `${(item.pricePence / 100).toFixed(2)} GBP`,
              link: item.link,
              image_link: item.imageUrl,
              additional_image_link: item.additionalImageUrls.slice(0, 10),
              brand: "Style Mantra",
              product_type: item.category,
            },
          },
        ],
      },
    );
    const errors = json.validation_status?.flatMap((v) => v.errors ?? []) ?? [];
    if (errors.length) throw new WhatsAppApiError(errors.map((e) => e.message).join("; "), 200, null, false);
    return { retailerId: item.retailerId };
  }

  async setCatalogItemAvailability(retailerId: string, inStock: boolean) {
    if (!this.cfg.catalogId) return;
    await this.call(`${this.cfg.catalogId}/items_batch`, {
      item_type: "PRODUCT_ITEM",
      requests: [{ method: "UPDATE", data: { id: retailerId, availability: inStock ? "in stock" : "out of stock" } }],
    });
  }
}

/** Logs instead of sending. Used when WHATSAPP_MODE=mock, and in tests. */
export class MockWhatsAppClient implements WhatsAppClient {
  readonly sent: Array<{ kind: "template" | "text"; to: string; payload: unknown }> = [];
  readonly catalog = new Map<string, CatalogItem>();
  private n = 0;
  /** Tests: decide Meta's reply per send (a status, or throw a WhatsAppApiError). */
  respond?: (input: SendTemplateInput, n: number) => { messageStatus?: string } | void;
  constructor(private readonly log = true) {}

  async sendTemplate(input: SendTemplateInput) {
    const r = this.respond?.(input, this.n + 1); // may throw: nothing is recorded as sent
    this.sent.push({ kind: "template", to: input.to, payload: input });
    if (this.log) console.info("[whatsapp:mock] template", input.template, "->", input.to, JSON.stringify(input.components));
    return { messageId: `wamid.mock.${++this.n}`, messageStatus: r?.messageStatus ?? "accepted" };
  }
  async sendText(to: string, body: string) {
    this.sent.push({ kind: "text", to, payload: body });
    if (this.log) console.info("[whatsapp:mock] text ->", to, body);
    return { messageId: `wamid.mock.${++this.n}` };
  }
  async upsertCatalogItem(item: CatalogItem) {
    this.catalog.set(item.retailerId, item);
    if (this.log) console.info("[whatsapp:mock] catalogue upsert", item.retailerId);
    return { retailerId: item.retailerId };
  }
  async setCatalogItemAvailability(retailerId: string, inStock: boolean) {
    const item = this.catalog.get(retailerId);
    if (item) item.inStock = inStock;
  }
}

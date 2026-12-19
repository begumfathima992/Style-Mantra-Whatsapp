import { describe, expect, it, vi } from "vitest";
import { GraphWhatsAppClient, toPositional, WhatsAppApiError, type TemplateComponent } from "@/lib/whatsapp/client";

const components: TemplateComponent[] = [
  { type: "header", parameters: [{ type: "image", image: { link: "https://x.test/a.jpg" } }] },
  { type: "body", parameters: [{ type: "text", parameter_name: "name", text: "Aisha" }] },
];
const ok = { messaging_product: "whatsapp", messages: [{ id: "wamid.OK" }] };
const paramError = { error: { message: "(#132000) Number of parameters does not match", code: 132000 } };
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function client(...responses: Response[]) {
  const fetchImpl = vi.fn(async () => responses.shift()!);
  const c = new GraphWhatsAppClient({ graphVersion: "v23.0", phoneNumberId: "123", accessToken: "t", catalogId: "", fetchImpl: fetchImpl as typeof fetch });
  const bodies = () => fetchImpl.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
  return { c, fetchImpl, bodies };
}
const input = { to: "+447700900123", template: "new_arrival", language: "en_GB", components };

describe("GraphWhatsAppClient.sendTemplate", () => {
  it("sends named parameters and returns Meta's raw response", async () => {
    const { c, bodies } = client(res(200, ok));
    const out = await c.sendTemplate(input);
    expect(out).toEqual({ messageId: "wamid.OK", raw: ok });
    expect(bodies()[0].template).toEqual({ name: "new_arrival", language: { code: "en_GB" }, components });
    expect(bodies()[0].to).toBe("447700900123");
  });

  it("retries once with positional parameters when Meta rejects the parameters", async () => {
    const { c, bodies, fetchImpl } = client(res(400, paramError), res(200, ok));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(c.sendTemplate(input)).resolves.toMatchObject({ messageId: "wamid.OK" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(bodies()[1].template.components[1]).toEqual({ type: "body", parameters: [{ type: "text", text: "Aisha" }] });
    expect(bodies()[1].template.components[0]).toEqual(components[0]); // header untouched
  });

  it("does not retry other errors, or when there are no named parameters", async () => {
    const auth = client(res(401, { error: { message: "bad token", code: 190 } }));
    await expect(auth.c.sendTemplate(input)).rejects.toBeInstanceOf(WhatsAppApiError);
    expect(auth.fetchImpl).toHaveBeenCalledTimes(1);

    const positional = client(res(400, paramError));
    await expect(positional.c.sendTemplate({ ...input, components: toPositional(components) })).rejects.toThrow(/132000/);
    expect(positional.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("surfaces the positional retry's error if that fails too", async () => {
    const { c, fetchImpl } = client(res(400, paramError), res(400, { error: { message: "still wrong", code: 132000 } }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(c.sendTemplate(input)).rejects.toThrow(/still wrong/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

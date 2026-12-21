import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The Supabase project is shared with another shop that owns `public`.
 * These checks stop a future migration from reaching outside schema `style_mantra`.
 * (scripts/test-shared-project.sh proves it against a real local Supabase.)
 */
const dir = path.resolve(import.meta.dirname, "../supabase/migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const strip = (sql: string) =>
  sql
    .replace(/--.*$/gm, "") // comments
    .replace(/\$\$[\s\S]*?\$\$/g, (body) => body.replace(/'[^']*'/g, "''")) // keep function bodies, drop literals
    .replace(/'[^']*'/g, "''"); // string literals
const sources = files.map((f) => ({ file: f, sql: readFileSync(path.join(dir, f), "utf8") }));
const code = sources.map((s) => ({ ...s, code: strip(s.sql) }));

describe("migrations stay inside style_mantra", () => {
  it("has exactly the expected migrations", () => {
    expect(files).toEqual([
      "20261218000000_style_mantra_init.sql",
      "20261218000100_style_mantra_grants.sql",
      "20261218000200_style_mantra_storage_upload_grant.sql",
      "20261221000000_style_mantra_customer_details.sql",
    ]);
  });

  // The one allowed exception: re-granting EXECUTE on the leftover public.is_staff() so photo
  // uploads don't fail (every storage.objects policy is evaluated on upload). Grant only, never more.
  const UPLOAD_GRANT = "20261218000200_style_mantra_storage_upload_grant.sql";
  const withoutAllowedPublic = (file: string, c: string) =>
    file === UPLOAD_GRANT
      ? c
          .replace(/to_regprocedure\(''\)/g, "")
          .replace(/has_function_privilege\(''\s*,\s*''\s*,\s*''\)/g, "")
          .replace(/grant\s+execute\s+on\s+function\s+public\.is_staff\(\)\s+to\s+authenticated\s*;/i, "")
      : c;

  it.each(code)("$file never mentions the public schema", ({ file, code: c }) => {
    const code = withoutAllowedPublic(file, c);
    expect(code).not.toMatch(/\bpublic\s*\./i);
    expect(code).not.toMatch(/\bin\s+schema\s+public\b/i);
    expect(code).not.toMatch(/\bschema\s+public\b/i);
  });

  it.each(code)("$file never uses `create or replace` (a clash must fail, not overwrite)", ({ code }) => {
    expect(code).not.toMatch(/create\s+or\s+replace/i);
  });

  it.each(code)("$file is a single transaction", ({ code }) => {
    expect(code.trim()).toMatch(/^begin;/i);
    expect(code.trim()).toMatch(/commit;$/i);
  });

  it.each(code)("$file creates objects only in style_mantra (except our storage policies)", ({ code }) => {
    const creates = [...code.matchAll(/\bcreate\s+(?:unique\s+)?(table|type|function|sequence|view|index|trigger|policy)\s+(?:if\s+not\s+exists\s+)?([\w."]+)([^;]*)/gi)];
    for (const [, kind, name, rest] of creates) {
      const k = kind!.toLowerCase();
      if (k === "index" || k === "trigger") {
        expect(rest, `${k} ${name}`).toMatch(/\bon\s+style_mantra\./i);
      } else if (k === "policy") {
        const on = /\bon\s+([\w.]+)/i.exec(rest!)?.[1] ?? "";
        if (on === "storage.objects") expect(name, "storage policy needs our prefix").toMatch(/^style_mantra_/);
        else expect(on, `policy ${name}`).toMatch(/^style_mantra\./);
      } else {
        expect(name, `${k} ${name}`).toMatch(/^style_mantra\./);
      }
    }
  });

  it("every storage policy is scoped to our bucket", () => {
    const init = code[0]!.code;
    const storagePolicies = [...init.matchAll(/create\s+policy\s+(\w+)\s+on\s+storage\.objects([^;]*);/gi)];
    expect(storagePolicies.length).toBeGreaterThan(0);
    const raw = sources[0]!.sql.replace(/--.*$/gm, "");
    for (const [, name] of storagePolicies) {
      const stmt = raw.slice(raw.indexOf(`create policy ${name}`)).split(";")[0]!;
      const usages = stmt.match(/bucket_id\s*=\s*'([^']+)'/g) ?? [];
      expect(usages.length, name).toBeGreaterThan(0);
      for (const u of usages) expect(u, name).toContain("'style-mantra-products'");
    }
  });

  it("only touches storage.buckets to insert our own bucket, without on-conflict", () => {
    const raw = sources[0]!.sql.replace(/--.*$/gm, "");
    const bucketStmts = raw.match(/[^;]*storage\.buckets[^;]*;/gi) ?? [];
    expect(bucketStmts).toHaveLength(1);
    expect(bucketStmts[0]).toMatch(/insert\s+into\s+storage\.buckets/i);
    expect(bucketStmts[0]).toContain("'style-mantra-products'");
    expect(bucketStmts[0]).not.toMatch(/on\s+conflict/i);
  });

  it("never writes to auth (only references auth.users / auth.uid())", () => {
    for (const { code: c } of code) {
      expect(c).not.toMatch(/\b(insert\s+into|update|delete\s+from|alter\s+table|drop\s+\w+)\s+auth\./i);
      for (const m of c.match(/\bauth\.\w+/g) ?? []) expect(["auth.users", "auth.uid"]).toContain(m);
    }
  });

  it("security definer functions pin an empty search_path", () => {
    for (const { code: c } of code) {
      for (const fn of c.match(/create\s+function[\s\S]*?\$\$/gi) ?? []) {
        if (/security\s+definer/i.test(fn)) expect(fn).toMatch(/set\s+search_path\s*=\s*''/i);
      }
    }
  });

  it("grants go only to anon, authenticated, service_role, on style_mantra objects", () => {
    const grants = code[1]!.code.match(/\bgrant\b[^;]*;/gi) ?? [];
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      const to = /\bto\s+([\w,\s]+);$/i.exec(g)?.[1]!.split(",").map((r) => r.trim()) ?? [];
      for (const role of to) expect(["anon", "authenticated", "service_role"]).toContain(role);
      expect(g).toMatch(/style_mantra/);
    }
  });
});

describe("cron.sql stays in its lane", () => {
  const cron = strip(readFileSync(path.resolve(dir, "../cron.sql"), "utf8"));
  it("does not enable extensions", () => expect(cron).not.toMatch(/create\s+extension/i));
  it("only schedules style-mantra jobs", () => {
    const raw = readFileSync(path.resolve(dir, "../cron.sql"), "utf8");
    const names = [...raw.matchAll(/cron\.schedule\(\s*'([^']+)'/g)].map((m) => m[1]);
    expect(names.length).toBe(3);
    for (const n of names) expect(n).toMatch(/^style-mantra-/);
    for (const m of raw.matchAll(/create_secret\([^,]+,\s*'([^']+)'/g)) expect(m[1]).toMatch(/^style_mantra_/);
  });
  it("job bodies only touch style_mantra", () => expect(cron).not.toMatch(/\bpublic\./i));
});

describe("storage upload grant (regression: permission denied for function is_staff)", () => {
  const sql = sources.find((s) => s.file === "20261218000200_style_mantra_storage_upload_grant.sql")!.sql;
  const c = strip(sql);
  it("grants execute on both is_staff functions to authenticated", () => {
    expect(c).toMatch(/grant\s+execute\s+on\s+function\s+style_mantra\.is_staff\(\)/i);
    expect(c).toMatch(/grant\s+execute\s+on\s+function\s+public\.is_staff\(\)\s+to\s+authenticated/i);
  });
  it("only grants: no revoke, drop, alter, create (except the DO block), or CASCADE", () => {
    expect(c).not.toMatch(/\b(revoke|drop|alter|truncate|delete|update|insert|cascade)\b/i);
    expect(c).not.toMatch(/\bcreate\b/i);
  });
  it("only touches public.is_staff() when it exists and the privilege is missing", () => {
    expect(sql).toMatch(/to_regprocedure\('public\.is_staff\(\)'\) is not null/);
    expect(sql).toMatch(/not has_function_privilege\('authenticated', 'public\.is_staff\(\)', 'execute'\)/);
  });
});

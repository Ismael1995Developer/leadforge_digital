import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_PAGE_REVALIDATE_SECONDS } from "@/lib/public-cache";

const home = readFileSync(resolve("Front_End/src/app/page.tsx"), "utf8");
const produto = readFileSync(
  resolve("Front_End/src/app/produtos/[slug]/page.tsx"),
  "utf8",
);

describe("páginas públicas em cache", () => {
  it("a home revalida a cada 5 minutos e não lê o banco no servidor", () => {
    expect(PUBLIC_PAGE_REVALIDATE_SECONDS).toBe(300);
    expect(home).toContain("export const revalidate = 300");
    expect(home).not.toContain("force-dynamic");
    expect(home).not.toContain("cachedPublicSitePackages");
    expect(home).not.toMatch(/cookies\s*\(/);
    expect(home).not.toMatch(/headers\s*\(/);
  });

  it("a página de produto também não busca pacote no render", () => {
    expect(produto).toContain("export const revalidate = 300");
    expect(produto).not.toContain("force-dynamic");
    expect(produto).not.toContain("cachedPublicSitePackages");
  });
});

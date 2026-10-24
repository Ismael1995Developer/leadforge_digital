import { describe, expect, it, vi } from "vitest";

vi.mock("@website/content/produtos", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@website/content/produtos")>();
  return {
    ...real,
    PRODUTOS: [
      {
        slug: "leadforge-crm",
        name: "LeadForge CRM",
        tagline: "t",
        updatedAt: "2026-10-14",
        seo: { title: "t", description: "d" },
        hero: { headline: "h", subheadline: "s" },
        benefits: [],
        faq: [],
        planSlugs: ["crm-start"],
      },
    ],
  };
});

import sitemap from "./sitemap";
import { absoluteUrl } from "@backend/lib/site";

describe("sitemap — páginas de produto", () => {
  it("cada produto entra com a data de atualização da própria configuração", () => {
    const entry = sitemap().find(
      (e) => e.url === absoluteUrl("/produtos/leadforge-crm"),
    );
    expect(entry).toBeTruthy();
    expect(entry?.lastModified).toBe("2026-10-14");
  });
});

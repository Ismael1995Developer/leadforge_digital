import { describe, expect, it, vi, beforeEach } from "vitest";

const mockGetActiveLogo = vi.fn();
const mockGetClientLatestLogo = vi.fn();
const mockReadUpload = vi.fn();

vi.mock("@backend/lib/marca/repository", () => ({
  getActiveLogo: () => mockGetActiveLogo(),
}));

vi.mock("@backend/lib/onboarding/repository", () => ({
  getClientLatestLogo: (clientId: string) => mockGetClientLatestLogo(clientId),
}));

vi.mock("@backend/lib/uploads/storage", () => ({
  readUpload: (path: string) => mockReadUpload(path),
}));

// PNG 1x1 mínimo válido (fixture), como data URI base64.
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

beforeEach(() => {
  mockGetActiveLogo.mockReset();
  mockGetClientLatestLogo.mockReset();
  mockReadUpload.mockReset();
});

describe("resolvePdfLogos", () => {
  it("resolve os dois logos quando ambos existem e são PNG", async () => {
    mockGetActiveLogo.mockResolvedValue(
      `data:image/png;base64,${TINY_PNG_BASE64}`,
    );
    mockGetClientLatestLogo.mockResolvedValue({
      filePath: "clientes/c1/onboarding/logo.png",
      mimeType: "image/png",
    });
    mockReadUpload.mockResolvedValue(Buffer.from(TINY_PNG_BASE64, "base64"));

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.leadforge).not.toBeNull();
    expect(logos.leadforge?.mimeType).toBe("image/png");
    expect(logos.client).not.toBeNull();
    expect(logos.client?.mimeType).toBe("image/png");
  });

  it("retorna client:null quando o cliente não tem logotipo cadastrado (sem lançar)", async () => {
    mockGetActiveLogo.mockResolvedValue(null);
    mockGetClientLatestLogo.mockResolvedValue(null);

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.client).toBeNull();
    expect(logos.leadforge).toBeNull();
  });

  it("cai em fallback (null) quando o logo do cliente é SVG (não embutível pelo pdf-lib)", async () => {
    mockGetActiveLogo.mockResolvedValue(null);
    mockGetClientLatestLogo.mockResolvedValue({
      filePath: "clientes/c1/onboarding/logo.svg",
      mimeType: "image/svg+xml",
    });

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.client).toBeNull();
    expect(mockReadUpload).not.toHaveBeenCalled();
  });

  it("cai em fallback (null) quando o logo do cliente é WebP (não embutível pelo pdf-lib)", async () => {
    mockGetActiveLogo.mockResolvedValue(null);
    mockGetClientLatestLogo.mockResolvedValue({
      filePath: "clientes/c1/onboarding/logo.webp",
      mimeType: "image/webp",
    });

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.client).toBeNull();
    expect(mockReadUpload).not.toHaveBeenCalled();
  });

  it("cai em fallback (null) sem lançar quando o arquivo sumiu do disco", async () => {
    mockGetActiveLogo.mockResolvedValue(null);
    mockGetClientLatestLogo.mockResolvedValue({
      filePath: "clientes/c1/onboarding/logo.png",
      mimeType: "image/png",
    });
    mockReadUpload.mockRejectedValue(
      new Error("ENOENT: arquivo não encontrado"),
    );

    const { resolvePdfLogos } = await import("./pdf-assets");
    await expect(resolvePdfLogos("c1")).resolves.toEqual(
      expect.objectContaining({ client: null }),
    );
  });

  it("falha ao resolver o logo da LeadForge não impede a resolução do logo do cliente", async () => {
    mockGetActiveLogo.mockRejectedValue(new Error("falha ao ler SpaceBrand"));
    mockGetClientLatestLogo.mockResolvedValue({
      filePath: "clientes/c1/onboarding/logo.png",
      mimeType: "image/png",
    });
    mockReadUpload.mockResolvedValue(Buffer.from(TINY_PNG_BASE64, "base64"));

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.leadforge).toBeNull();
    expect(logos.client).not.toBeNull();
  });

  it("data URI malformado do logo da LeadForge cai em fallback (null) sem lançar", async () => {
    mockGetActiveLogo.mockResolvedValue("não-é-um-data-uri-valido");
    mockGetClientLatestLogo.mockResolvedValue(null);

    const { resolvePdfLogos } = await import("./pdf-assets");
    const logos = await resolvePdfLogos("c1");

    expect(logos.leadforge).toBeNull();
  });
});

describe("getPdfLogoStatus", () => {
  it("reporta hasClientLogo/hasLeadforgeLogo sem devolver bytes", async () => {
    mockGetActiveLogo.mockResolvedValue(
      `data:image/png;base64,${TINY_PNG_BASE64}`,
    );
    mockGetClientLatestLogo.mockResolvedValue(null);

    const { getPdfLogoStatus } = await import("./pdf-assets");
    const status = await getPdfLogoStatus("c1");

    expect(status).toEqual({ hasClientLogo: false, hasLeadforgeLogo: true });
  });
});

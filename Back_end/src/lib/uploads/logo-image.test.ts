import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    clientLogo: { count: vi.fn(), create: vi.fn() },
    spaceBrand: { upsert: vi.fn() },
  },
}));
vi.mock("@backend/lib/uploads/storage", () => ({
  saveUpload: vi.fn(),
  deleteUpload: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { prisma } from "@backend/lib/prisma";
import { saveUpload } from "@backend/lib/uploads/storage";
import { createClientLogo } from "@backend/lib/clientLogos/repository";
import { upsertLogo } from "@backend/lib/marca/repository";
import { detectLogoFormat, logoServingHeaders } from "./logo-image";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const WEBP = new Uint8Array([
  ...[..."RIFF"].map((c) => c.charCodeAt(0)),
  0,
  0,
  0,
  0,
  ...[..."WEBP"].map((c) => c.charCodeAt(0)),
]);
const SVG_COM_SCRIPT = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/x")</script></svg>',
);

const file = (bytes: Uint8Array, name: string, type: string) =>
  new File([bytes as BlobPart], name, { type });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(saveUpload).mockImplementation(async (f: File) => ({
    filePath: `site/logos-clientes/${f.name}`,
    fileName: f.name,
    mimeType: f.type,
    size: f.size,
  }));
  vi.mocked(prisma.clientLogo.count).mockResolvedValue(0);
  vi.mocked(prisma.clientLogo.create).mockImplementation((async (a: {
    data: Record<string, unknown>;
  }) => ({
    id: "l1",
    active: true,
    createdAt: new Date(),
    sortOrder: 0,
    ...a.data,
  })) as never);
});

describe("detectLogoFormat", () => {
  it("reconhece PNG, JPEG e WebP pelos bytes", () => {
    expect(detectLogoFormat(PNG)?.ext).toBe(".png");
    expect(detectLogoFormat(JPEG)?.ext).toBe(".jpg");
    expect(detectLogoFormat(WEBP)?.ext).toBe(".webp");
  });

  it("recusa SVG, texto, GIF e vazio", () => {
    expect(detectLogoFormat(SVG_COM_SCRIPT)).toBeNull();
    expect(detectLogoFormat(new TextEncoder().encode("<html>"))).toBeNull();
    expect(detectLogoFormat(new TextEncoder().encode("GIF89a...."))).toBeNull();
    expect(detectLogoFormat(new Uint8Array())).toBeNull();
  });
});

describe("logoServingHeaders", () => {
  it("raster: inline, nosniff e CSP sandbox", () => {
    const h = logoServingHeaders("image/png");
    expect(h["Content-Disposition"]).toBeUndefined();
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Content-Security-Policy"]).toContain("sandbox");
  });

  it("SVG legado: attachment + sandbox (não executa aberto direto)", () => {
    const h = logoServingHeaders("image/svg+xml");
    expect(h["Content-Disposition"]).toMatch(/^attachment/);
    expect(h["Content-Security-Policy"]).toContain("sandbox");
  });
});

describe("createClientLogo (logos do site)", () => {
  it("recusa SVG com script", async () => {
    await expect(
      createClientLogo(
        "Acme",
        file(SVG_COM_SCRIPT, "logo.svg", "image/svg+xml"),
      ),
    ).rejects.toThrow(/PNG, JPG ou WebP/);
    expect(saveUpload).not.toHaveBeenCalled();
  });

  it("recusa MIME falso (SVG declarado como image/png)", async () => {
    await expect(
      createClientLogo("Acme", file(SVG_COM_SCRIPT, "logo.png", "image/png")),
    ).rejects.toThrow();
    expect(saveUpload).not.toHaveBeenCalled();
  });

  it("recusa extensão falsa (HTML com nome .webp e type image/webp)", async () => {
    await expect(
      createClientLogo(
        "Acme",
        file(
          new TextEncoder().encode("<script>1</script>"),
          "a.webp",
          "image/webp",
        ),
      ),
    ).rejects.toThrow();
    expect(saveUpload).not.toHaveBeenCalled();
  });

  it.each([
    ["png", PNG, "image/png", ".png"],
    ["jpeg", JPEG, "image/jpeg", ".jpg"],
    ["webp", WEBP, "image/webp", ".webp"],
  ])("aceita %s válido", async (_n, bytes, type, ext) => {
    await createClientLogo("Acme", file(bytes, `x${ext}`, type));
    expect(saveUpload).toHaveBeenCalledOnce();
  });

  it("grava a extensão do formato REAL, não a do nome enviado", async () => {
    // PNG verdadeiro com nome ".svg": nunca pode ser servido como SVG.
    await createClientLogo("Acme", file(PNG, "logo.svg", "image/svg+xml"));
    const saved = vi.mocked(saveUpload).mock.calls[0][0] as File;
    expect(saved.name).toBe("logo.png");
  });

  it("recusa arquivo acima de 2 MB sem ler o conteúdo", async () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "a.png", {
      type: "image/png",
    });
    await expect(createClientLogo("Acme", big)).rejects.toThrow(/grande/);
  });
});

describe("upsertLogo (logo do Space)", () => {
  const uri = (mime: string, bytes: Uint8Array) =>
    `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

  it("recusa data URI de SVG", async () => {
    await expect(
      upsertLogo(uri("image/svg+xml", SVG_COM_SCRIPT)),
    ).rejects.toThrow(/PNG, JPG ou WebP/);
    expect(prisma.spaceBrand.upsert).not.toHaveBeenCalled();
  });

  it("recusa prefixo PNG com bytes de SVG", async () => {
    await expect(upsertLogo(uri("image/png", SVG_COM_SCRIPT))).rejects.toThrow(
      /arquivo real/,
    );
    expect(prisma.spaceBrand.upsert).not.toHaveBeenCalled();
  });

  it("aceita PNG real", async () => {
    await upsertLogo(uri("image/png", PNG));
    expect(prisma.spaceBrand.upsert).toHaveBeenCalledOnce();
  });
});

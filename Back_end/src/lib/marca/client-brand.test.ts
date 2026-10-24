import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/clientes/repository", () => ({ getClient: vi.fn() }));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    client: { findFirst: vi.fn() },
    clientBrand: {
      upsert: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
  },
}));

import { prisma } from "@backend/lib/prisma";
import { getClient } from "@backend/lib/clientes/repository";
import {
  upsertClientLogo,
  deleteClientLogo,
  getClientLogoForPanel,
  getClientLogoForEmbedding,
  CLIENT_LOGO_MAX_BYTES,
} from "./client-brand";
import { NotFoundError, BadRequestError } from "@backend/lib/api";

const mockGetClient = getClient as unknown as ReturnType<typeof vi.fn>;
const mockUpsert = prisma.clientBrand.upsert as unknown as ReturnType<
  typeof vi.fn
>;
const mockUpdateMany = prisma.clientBrand.updateMany as unknown as ReturnType<
  typeof vi.fn
>;
const mockFindUnique = prisma.clientBrand.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const mockClientFindFirst = prisma.client.findFirst as unknown as ReturnType<
  typeof vi.fn
>;

const FAKE_CLIENT = { id: "c1", companyName: "Padaria do Zé" };

// PNG 1x1 mínimo válido (mesma fixture de pdf-assets.test.ts), como data URI.
const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const VALID_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_B64}`;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("upsertClientLogo — validação", () => {
  it("recusa data URI mal formado", async () => {
    await expect(upsertClientLogo("c1", "not-a-data-uri")).rejects.toThrow(
      BadRequestError,
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("recusa SVG (sem assinatura de conteúdo verificável)", async () => {
    const svgDataUri = `data:image/svg+xml;base64,${Buffer.from("<svg></svg>").toString("base64")}`;
    await expect(upsertClientLogo("c1", svgDataUri)).rejects.toThrow(
      /SVG não é aceito/,
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("recusa arquivo maior que o teto", async () => {
    const big = Buffer.alloc(CLIENT_LOGO_MAX_BYTES + 1, 0);
    const dataUri = `data:image/png;base64,${big.toString("base64")}`;
    await expect(upsertClientLogo("c1", dataUri)).rejects.toThrow(
      /excede o limite/,
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("recusa data URI vazio de conteúdo (regex não casa sem nada após 'base64,')", async () => {
    const dataUri = "data:image/png;base64,";
    await expect(upsertClientLogo("c1", dataUri)).rejects.toThrow(
      BadRequestError,
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("recusa payload que decodifica para zero bytes (só caracteres inválidos de base64)", async () => {
    const dataUri = "data:image/png;base64,!!!";
    await expect(upsertClientLogo("c1", dataUri)).rejects.toThrow(/vazio/);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("recusa tipo REAL diferente do declarado — um .txt disfarçado de .png (tipo real, não só nome)", async () => {
    const fakePng = Buffer.from("isto não é um PNG de verdade, só texto");
    const dataUri = `data:image/png;base64,${fakePng.toString("base64")}`;
    await expect(upsertClientLogo("c1", dataUri)).rejects.toThrow(
      /não é um arquivo real do tipo declarado/,
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("aceita PNG real dentro do limite e grava por upsert", async () => {
    mockGetClient.mockResolvedValue(FAKE_CLIENT);
    mockUpsert.mockResolvedValue({});

    await upsertClientLogo("c1", VALID_PNG_DATA_URI);

    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: "c1" },
        create: expect.objectContaining({
          tenantId: "leadforge",
          clientId: "c1",
          logoData: VALID_PNG_DATA_URI,
        }),
        update: { logoData: VALID_PNG_DATA_URI },
      }),
    );
  });

  it("valida ANTES de resolver o cliente — arquivo inválido nunca chega a consultar isolamento/banco", async () => {
    await expect(upsertClientLogo("c1", "not-a-data-uri")).rejects.toThrow(
      BadRequestError,
    );
    expect(mockGetClient).not.toHaveBeenCalled();
  });
});

describe("isolamento — delega a getClient, mesmo 404 genérico", () => {
  it("upsertClientLogo: cliente de outro tenant/espaço → NotFoundError, nada gravado", async () => {
    mockGetClient.mockResolvedValue(null);
    await expect(
      upsertClientLogo("c-outro-espaco", VALID_PNG_DATA_URI),
    ).rejects.toThrow(NotFoundError);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("deleteClientLogo: cliente de outro tenant/espaço → NotFoundError, nada apagado", async () => {
    mockGetClient.mockResolvedValue(null);
    await expect(deleteClientLogo("c-outro-espaco")).rejects.toThrow(
      NotFoundError,
    );
    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  it("deleteClientLogo: cliente válido sem logo salvo ainda — idempotente, não lança", async () => {
    mockGetClient.mockResolvedValue(FAKE_CLIENT);
    // `updateMany` não conhece "registro não encontrado": ausência da linha é
    // simplesmente `count: 0`. É por isso que a implementação o prefere a
    // `update` — a idempotência sai de graça, sem engolir exceção alguma.
    mockUpdateMany.mockResolvedValue({ count: 0 });
    await expect(deleteClientLogo("c1")).resolves.toBeUndefined();
  });

  it("deleteClientLogo: erro REAL do banco sobe — idempotência não vira engolidor de falha", async () => {
    mockGetClient.mockResolvedValue(FAKE_CLIENT);
    mockUpdateMany.mockRejectedValue(new Error("connection terminated"));
    await expect(deleteClientLogo("c1")).rejects.toThrow(
      "connection terminated",
    );
  });

  it("getClientLogoForPanel: cliente de outro tenant/espaço → NotFoundError", async () => {
    mockGetClient.mockResolvedValue(null);
    await expect(getClientLogoForPanel("c-outro-espaco")).rejects.toThrow(
      NotFoundError,
    );
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it("getClientLogoForPanel: cliente válido devolve o logoData salvo", async () => {
    mockGetClient.mockResolvedValue(FAKE_CLIENT);
    mockFindUnique.mockResolvedValue({ logoData: VALID_PNG_DATA_URI });
    await expect(getClientLogoForPanel("c1")).resolves.toBe(VALID_PNG_DATA_URI);
  });
});

describe("getClientLogoForEmbedding — leitura pública, sem sessão/espaço", () => {
  it("cliente inexistente ou de outro tenant → null, nunca lança (rota pública não pode 500)", async () => {
    mockClientFindFirst.mockResolvedValue(null);
    await expect(getClientLogoForEmbedding("qualquer")).resolves.toBeNull();
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it("cliente existe no tenant, sem logo salvo → null", async () => {
    mockClientFindFirst.mockResolvedValue({ id: "c1" });
    mockFindUnique.mockResolvedValue(null);
    await expect(getClientLogoForEmbedding("c1")).resolves.toBeNull();
  });

  it("cliente existe, com logo → devolve o data URI, sem nunca chamar getClient (não depende de sessão)", async () => {
    mockClientFindFirst.mockResolvedValue({ id: "c1" });
    mockFindUnique.mockResolvedValue({ logoData: VALID_PNG_DATA_URI });
    await expect(getClientLogoForEmbedding("c1")).resolves.toBe(
      VALID_PNG_DATA_URI,
    );
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it("nunca filtra por espaço — mesmo padrão de getClientCaseImagePath", async () => {
    mockClientFindFirst.mockResolvedValue({ id: "c1" });
    mockFindUnique.mockResolvedValue({ logoData: VALID_PNG_DATA_URI });
    await getClientLogoForEmbedding("c1");
    const whereArg = mockClientFindFirst.mock.calls[0][0].where;
    expect(whereArg).not.toHaveProperty("space");
    expect(whereArg).toMatchObject({
      id: "c1",
      tenantId: "leadforge",
      deletedAt: null,
    });
  });
});

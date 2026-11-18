/**
 * Feature-044: chamado, sugestão e indicação vindos do LegisPro pela ponte.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createSupportRequest = vi.fn();
const createIdea = vi.fn();
const getFlowReferral = vi.fn();
const getProgram = vi.fn();

vi.mock("@backend/lib/saas-support/repository", () => ({
  createSupportRequest: (...a: unknown[]) => createSupportRequest(...a),
}));
// Mock completo: o módulo real puxa @/auth (colisão do runner com next-auth).
vi.mock("@backend/lib/saas-ideas/repository", async () => {
  const { z } = await import("zod");
  return {
    createIdea: (...a: unknown[]) => createIdea(...a),
    ideaCreateSchema: z
      .object({
        title: z.string().trim().min(3).max(100),
        description: z.string().trim().min(3).max(1000),
      })
      .strict(),
  };
});
vi.mock("@backend/lib/saas-referral/repository", () => ({
  getFlowReferral: (...a: unknown[]) => getFlowReferral(...a),
}));
vi.mock("@backend/lib/saas-referral/growth", () => ({
  getProgram: (...a: unknown[]) => getProgram(...a),
}));

import {
  bridgeIdeaSchema,
  bridgeSupportSchema,
  createLegisproIdea,
  createLegisproSupportRequest,
  loadLegisproReferral,
} from "./support-bridge";

const db = {
  saasOrganization: {
    findUnique: vi.fn(async () => ({ tenantId: "tenant-org1" })),
  },
  tenantMembership: {
    findFirst: vi.fn(async () => ({ userId: "titular-1" })),
  },
} as never;
const requester = { name: "Ana Titular", email: "Ana@Escritorio.test" };

beforeEach(() => {
  vi.clearAllMocks();
  createSupportRequest.mockResolvedValue({
    created: true,
    request: { id: "r1" },
  });
  createIdea.mockResolvedValue({ id: "i1" });
});

describe("chamado do LegisPro", () => {
  it("valida igual ao Flow e exige quem abriu", () => {
    const ok = {
      category: "PROBLEM",
      subject: "Agenda não abre",
      description: "Ao clicar em Agenda a tela fica em branco.",
      idempotencyKey: "chave-12345678",
      requester,
    };
    expect(bridgeSupportSchema.safeParse(ok).success).toBe(true);
    expect(
      bridgeSupportSchema.safeParse({ ...ok, requester: undefined }).success,
    ).toBe(false);
    expect(
      bridgeSupportSchema.safeParse({ ...ok, organizationId: "outra" }).success,
    ).toBe(false);
  });

  it("entra em nome do titular (para virar ticket), com quem abriu na descrição e limite por pessoa", async () => {
    await createLegisproSupportRequest(db, "org1", {
      category: "PROBLEM",
      subject: "Agenda não abre",
      description: "Tela em branco.",
      idempotencyKey: "chave-12345678",
      requester,
    });
    const input = createSupportRequest.mock.calls[0]![1] as {
      userId: string | null;
      rateKey: string;
      organizationId: string;
      data: { description: string; idempotencyKey: string };
    };
    expect(input.userId).toBe("titular-1");
    expect(input.organizationId).toBe("org1");
    expect(input.rateKey).toBe("legispro:org1:ana@escritorio.test");
    expect(input.data.description).toBe(
      "Tela em branco.\n\n— Enviado pelo LegisPro por Ana Titular <Ana@Escritorio.test>",
    );
    expect(input.data.idempotencyKey).toBe("chave-12345678");
    expect(input.data).not.toHaveProperty("requester");
  });
});

describe("sugestão do LegisPro", () => {
  it("vai para Ideias sem autor, com quem enviou no texto", async () => {
    expect(
      bridgeIdeaSchema.safeParse({
        title: "Exportar agenda",
        description: "Exportar a agenda em PDF.",
        requester,
      }).success,
    ).toBe(true);
    await createLegisproIdea(db, "org1", {
      title: "Exportar agenda",
      description: "Exportar a agenda em PDF.",
      requester,
    });
    expect(createIdea.mock.calls[0]![1]).toMatchObject({
      organizationId: "org1",
      userId: null,
      data: {
        title: "Exportar agenda",
        description: expect.stringContaining("Enviado pelo LegisPro por Ana"),
      },
    });
  });
});

describe("indicação do LegisPro", () => {
  it("usa o programa do LegisPro e devolve o caminho do link", async () => {
    getFlowReferral.mockResolvedValue({
      code: "ABC123",
      referred: 2,
      converted: 1,
      eligible: 0,
      creditBalanceCents: 0,
      rewardType: "SEATS",
      rewardAmount: 2,
      rewardMonths: 12,
      validationDays: 0,
    });
    getProgram.mockResolvedValue({ active: true });
    const view = await loadLegisproReferral(db, "org1");
    expect(getFlowReferral).toHaveBeenCalledWith(db, "org1", "erp_juridico");
    expect(getProgram).toHaveBeenCalledWith(db, "erp_juridico");
    expect(view).toMatchObject({
      code: "ABC123",
      active: true,
      path: "/assinar?produto=erp_juridico&ref=ABC123",
    });
  });
});

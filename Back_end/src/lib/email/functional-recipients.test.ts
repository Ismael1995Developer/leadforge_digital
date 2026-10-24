/**
 * Registry + resolveClientPrimaryEmail + upsert/clear (Etapa 12).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const logCommercialEvent = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);

vi.mock("@backend/lib/comercial/eventos", () => ({ logCommercialEvent }));

const clientFindFirst = vi.hoisted(() => vi.fn());
const functionalFindFirst = vi.hoisted(() => vi.fn());
const functionalFindMany = vi.hoisted(() => vi.fn());
const functionalUpsert = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const functionalDelete = vi.hoisted(() => vi.fn().mockResolvedValue({}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    client: { findFirst: clientFindFirst },
    clientFunctionalEmailRecipient: {
      findFirst: functionalFindFirst,
      findMany: functionalFindMany,
      upsert: functionalUpsert,
      delete: functionalDelete,
    },
  },
}));

import {
  clearClientFunctionalRecipient,
  normalizePrimaryEmail,
  resolveClientPrimaryEmail,
  upsertClientFunctionalRecipient,
} from "./functional-recipients";
import {
  EMAIL_FUNCTIONAL_PURPOSE_META,
  isPrimaryOverrideAllowed,
} from "./functional-purposes";
import { BadRequestError } from "@backend/lib/api";

describe("functional purposes registry", () => {
  it("FINANCE disponível; PROPOSALS/CONTRACTS reservados", () => {
    expect(EMAIL_FUNCTIONAL_PURPOSE_META.FINANCE.primaryOverrideAllowed).toBe(
      true,
    );
    expect(isPrimaryOverrideAllowed("PROPOSALS")).toBe(false);
    expect(isPrimaryOverrideAllowed("CONTRACTS")).toBe(false);
    expect(EMAIL_FUNCTIONAL_PURPOSE_META.PROPOSALS.blockedNote).toMatch(
      /link de ação/i,
    );
    expect(EMAIL_FUNCTIONAL_PURPOSE_META.CONTRACTS.blockedNote).toMatch(
      /assinatura/i,
    );
  });
});

describe("normalizePrimaryEmail", () => {
  it("aceita e-mail válido lowercase", () => {
    expect(normalizePrimaryEmail("  Financeiro@Cliente.COM ")).toBe(
      "financeiro@cliente.com",
    );
  });

  it("rejeita CRLF / lista / inválido", () => {
    expect(() => normalizePrimaryEmail("a@b.com\r\nBcc:x@y.com")).toThrow(
      BadRequestError,
    );
    expect(() => normalizePrimaryEmail("a@b.com,c@d.com")).toThrow(
      BadRequestError,
    );
    expect(() => normalizePrimaryEmail("nao-email")).toThrow(BadRequestError);
  });
});

describe("resolveClientPrimaryEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientFindFirst.mockResolvedValue({
      id: "c1",
      email: "contato@cliente.com",
    });
    functionalFindFirst.mockResolvedValue(null);
  });

  it("FINANCE ausente → Client.email", async () => {
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r).toEqual({
      email: "contato@cliente.com",
      source: "CLIENT_DEFAULT",
      purpose: "FINANCE",
    });
  });

  it("FINANCE configurado ativo → FUNCTIONAL", async () => {
    functionalFindFirst.mockResolvedValue({
      email: "financeiro@cliente.com",
    });
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r.source).toBe("FUNCTIONAL");
    expect(r.email).toBe("financeiro@cliente.com");
  });

  it("FINANCE inactive (find ativo vazio) → Client.email", async () => {
    // findFirst com active:true não acha → fallback
    functionalFindFirst.mockResolvedValue(null);
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r.source).toBe("CLIENT_DEFAULT");
    expect(r.email).toBe("contato@cliente.com");
  });

  it("Client.email mudou → fallback acompanha", async () => {
    clientFindFirst.mockResolvedValue({
      id: "c1",
      email: "novo@cliente.com",
    });
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r.email).toBe("novo@cliente.com");
    expect(r.source).toBe("CLIENT_DEFAULT");
  });

  it("FUNCTIONAL permanece mesmo se Client.email mudou", async () => {
    clientFindFirst.mockResolvedValue({
      id: "c1",
      email: "novo@cliente.com",
    });
    functionalFindFirst.mockResolvedValue({
      email: "financeiro@cliente.com",
    });
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r.email).toBe("financeiro@cliente.com");
    expect(r.source).toBe("FUNCTIONAL");
  });

  it("sem Client + sem functional → NONE", async () => {
    clientFindFirst.mockResolvedValue(null);
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "ghost",
      purpose: "FINANCE",
    });
    expect(r.source).toBe("NONE");
    expect(r.email).toBeNull();
  });

  it("Client sem email + sem functional → NONE", async () => {
    clientFindFirst.mockResolvedValue({ id: "c1", email: null });
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(r.source).toBe("NONE");
  });

  it("PROPOSALS nunca usa override (mesmo com linha no banco)", async () => {
    functionalFindFirst.mockResolvedValue({
      email: "propostas@cliente.com",
    });
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "PROPOSALS",
    });
    expect(functionalFindFirst).not.toHaveBeenCalled();
    expect(r.source).toBe("CLIENT_DEFAULT");
    expect(r.email).toBe("contato@cliente.com");
  });

  it("CONTRACTS nunca usa override", async () => {
    const r = await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "c1",
      purpose: "CONTRACTS",
    });
    expect(functionalFindFirst).not.toHaveBeenCalled();
    expect(r.source).toBe("CLIENT_DEFAULT");
  });

  it("escopo tenant+space no Client", async () => {
    await resolveClientPrimaryEmail({
      tenantId: "leadforge",
      space: "solar",
      clientId: "c1",
      purpose: "FINANCE",
    });
    expect(clientFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: "leadforge",
          space: "solar",
          id: "c1",
        }),
      }),
    );
  });
});

describe("upsert / clear", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientFindFirst.mockResolvedValue({
      id: "c1",
      email: "contato@cliente.com",
      companyName: "Acme",
    });
    functionalFindMany.mockResolvedValue([]);
    functionalFindFirst.mockResolvedValue(null);
  });

  it("PUT FINANCE grava e audita sem e-mail no metadata", async () => {
    functionalFindMany.mockResolvedValue([
      {
        purpose: "FINANCE",
        email: "financeiro@cliente.com",
        name: null,
        active: true,
      },
    ]);
    await upsertClientFunctionalRecipient("leadforge", "marketing", {
      clientId: "c1",
      purpose: "FINANCE",
      email: "Financeiro@Cliente.com",
      actorId: "admin-1",
    });
    expect(functionalUpsert).toHaveBeenCalled();
    expect(logCommercialEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "client.functional_email_set",
        metadata: {
          clientId: "c1",
          purpose: "FINANCE",
          action: "upsert",
        },
      }),
    );
  });

  it("PUT PROPOSALS rejeitado", async () => {
    await expect(
      upsertClientFunctionalRecipient("leadforge", "marketing", {
        clientId: "c1",
        purpose: "PROPOSALS",
        email: "x@y.com",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(functionalUpsert).not.toHaveBeenCalled();
  });

  it("DELETE restaura padrão", async () => {
    functionalFindFirst.mockResolvedValue({ id: "row-1" });
    await clearClientFunctionalRecipient("leadforge", "marketing", {
      clientId: "c1",
      purpose: "FINANCE",
      actorId: "admin-1",
    });
    expect(functionalDelete).toHaveBeenCalledWith({ where: { id: "row-1" } });
    expect(logCommercialEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "client.functional_email_cleared",
        metadata: {
          clientId: "c1",
          purpose: "FINANCE",
          action: "delete",
        },
      }),
    );
  });
});

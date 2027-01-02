/**
 * Quem exclui lançamento (exclusão lógica, só para duplicidade) — decisão do
 * proprietário de 2026-10-08: dono, Master ou administrador LOGADOS. A chave
 * de agente só com a concessão DELETE do espaço (Feature-081); escrita não
 * basta. O que ela pode excluir: `delete-por-chave.contract.integration.test`.
 */

import { describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@backend/lib/api";
import { SPACES } from "@backend/lib/spaces/config";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpace: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({ getAdminAccess: vi.fn() }));
vi.mock("./tenant", () => ({ assertFinanceTenantId: vi.fn() }));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));

import type { FinanceGrantCapability } from "./access-grants";
import {
  assertCanDeleteInvoice,
  canDeleteInvoice,
  type FinanceAccess,
} from "./authz";

function acesso(
  user: FinanceAccess["user"],
  extra: Partial<FinanceAccess> = {},
): FinanceAccess {
  return {
    user,
    tenantId: "t1",
    space: SPACES.marketing,
    master: false,
    owner: false,
    grants: new Set(),
    sensitive: false,
    ...extra,
  };
}

describe("assertCanDeleteInvoice", () => {
  it("dono e administrador logados excluem", () => {
    expect(() =>
      assertCanDeleteInvoice(
        acesso(
          { id: "u1", role: "colaborador", via: "session" },
          { owner: true },
        ),
      ),
    ).not.toThrow();
    expect(() =>
      assertCanDeleteInvoice(
        acesso({ id: "u2", role: "admin", via: "session" }),
      ),
    ).not.toThrow();
  });

  it("chave de agente só exclui com a concessão DELETE", () => {
    const chave = (grants: FinanceGrantCapability[]) =>
      acesso(
        { id: "a1", role: "colaborador", via: "api-key" },
        { grants: new Set(grants) },
      );
    expect(() => assertCanDeleteInvoice(chave(["READ", "WRITE"]))).toThrow(
      ForbiddenError,
    );
    expect(() => assertCanDeleteInvoice(chave(["DELETE"]))).toThrow(
      ForbiddenError,
    );
    expect(() =>
      assertCanDeleteInvoice(chave(["READ", "DELETE"])),
    ).not.toThrow();
  });

  it("papel nunca vale pela chave, nem como dona", () => {
    expect(() =>
      assertCanDeleteInvoice(
        acesso(
          { id: "a1", role: "colaborador", via: "api-key" },
          { owner: true },
        ),
      ),
    ).toThrow(ForbiddenError);
  });

  it("colaborador não exclui — nem com escrita concedida no Financeiro", () => {
    expect(() =>
      assertCanDeleteInvoice(
        acesso({ id: "u3", role: "colaborador", via: "session" }),
      ),
    ).toThrow(/Cancelar com motivo/);
    expect(() =>
      assertCanDeleteInvoice(
        acesso(
          { id: "u4", role: "colaborador", via: "session" },
          { grants: new Set(["READ", "WRITE"]) },
        ),
      ),
    ).toThrow(/Cancelar com motivo/);
  });
});

describe("canDeleteInvoice — o botão Excluir segue a mesma regra", () => {
  it("mostra para dono, Master e administrador logados", () => {
    expect(
      canDeleteInvoice(
        acesso(
          { id: "u1", role: "colaborador", via: "session" },
          { owner: true },
        ),
      ),
    ).toBe(true);
    expect(
      canDeleteInvoice(
        acesso(
          { id: "m1", role: "colaborador", via: "session" },
          { master: true },
        ),
      ),
    ).toBe(true);
    expect(
      canDeleteInvoice(acesso({ id: "u2", role: "admin", via: "session" })),
    ).toBe(true);
  });

  it("esconde de chave de agente e de colaborador, mesmo com escrita concedida", () => {
    expect(
      canDeleteInvoice(
        acesso({ id: "a1", role: "admin", via: "api-key" }, { owner: true }),
      ),
    ).toBe(false);
    expect(
      canDeleteInvoice(
        acesso(
          { id: "u4", role: "colaborador", via: "session" },
          { grants: new Set(["READ", "WRITE"]) },
        ),
      ),
    ).toBe(false);
  });
});

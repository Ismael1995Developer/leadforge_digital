/**
 * Teste unitário (sem DB) de `safeImportErrorMessage` — a peça que garante
 * "não expor stack trace/Prisma error na UI" na importação parcial: erros
 * de negócio conhecidos (BadRequestError/ConflictError/...) mantêm a
 * mensagem original (já pensada pra tela); qualquer outro erro (Prisma cru,
 * bug inesperado) vira um texto genérico fixo.
 */

import { describe, expect, it, vi } from "vitest";

// `./import` importa `@backend/lib/clientes/identity` e `@backend/lib/crm/repository`, que
// puxam `@backend/lib/tenant/context` → `@/auth` (next-auth) — mesmo problema de
// resolução documentado em `identity.integration.test.ts`. Não é usado por
// este teste (só testamos a função pura abaixo), só precisa existir pra
// resolver o import.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api";
import { safeImportErrorMessage } from "./import";

const GENERIC_MESSAGE =
  "Não foi possível importar esta empresa. Tente novamente ou revise os dados coletados.";

describe("safeImportErrorMessage", () => {
  it("preserva a mensagem de BadRequestError (ex.: CNPJ inválido)", () => {
    expect(safeImportErrorMessage(new BadRequestError("CNPJ inválido."))).toBe(
      "CNPJ inválido.",
    );
  });

  it("preserva a mensagem de ConflictError (ex.: conflito de identidade)", () => {
    expect(
      safeImportErrorMessage(
        new ConflictError(
          "Encontramos mais de um cliente com sinais diferentes.",
        ),
      ),
    ).toBe("Encontramos mais de um cliente com sinais diferentes.");
  });

  it("preserva NotFoundError/ForbiddenError/UnauthorizedError/ServiceUnavailableError", () => {
    expect(
      safeImportErrorMessage(new NotFoundError("Cliente não encontrado.")),
    ).toBe("Cliente não encontrado.");
    expect(safeImportErrorMessage(new ForbiddenError("Sem permissão."))).toBe(
      "Sem permissão.",
    );
    expect(
      safeImportErrorMessage(new UnauthorizedError("Sessão expirada.")),
    ).toBe("Sessão expirada.");
    expect(
      safeImportErrorMessage(
        new ServiceUnavailableError("Serviço indisponível."),
      ),
    ).toBe("Serviço indisponível.");
  });

  it("mascara um erro genérico/inesperado com o texto fixo (nunca a mensagem original)", () => {
    const err = new Error("connect ECONNREFUSED 127.0.0.1:5432");
    expect(safeImportErrorMessage(err)).toBe(GENERIC_MESSAGE);
  });

  it("mascara algo que parece erro do Prisma (detalhe de schema/coluna nunca vaza)", () => {
    const prismaLikeError = new Error(
      'Unique constraint failed on the fields: (`cpfCnpj`) — table "Client" column "cpfCnpj"',
    );
    const message = safeImportErrorMessage(prismaLikeError);
    expect(message).toBe(GENERIC_MESSAGE);
    expect(message).not.toContain("cpfCnpj");
    expect(message).not.toContain("constraint");
  });

  it("mascara um valor lançado que nem é instância de Error", () => {
    expect(safeImportErrorMessage("string crua lançada")).toBe(GENERIC_MESSAGE);
    expect(safeImportErrorMessage(undefined)).toBe(GENERIC_MESSAGE);
  });
});

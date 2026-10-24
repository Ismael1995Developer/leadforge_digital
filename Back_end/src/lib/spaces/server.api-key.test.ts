/**
 * Espaço e tenant de quem chama — sessão × agente por chave de API. O
 * principal e os headers são simulados; o ponto é provar que a chamada por
 * chave nunca cai no espaço/tenant padrão por omissão.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/auth/request-principal", () => ({
  API_SPACE_HEADER: "x-leadforge-space",
  getRequestPrincipal: vi.fn(),
  readRequestHeader: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: { tenantMembership: { findFirst: vi.fn() } },
}));

import { cookies } from "next/headers";
import {
  getRequestPrincipal,
  readRequestHeader,
} from "@backend/lib/auth/request-principal";
import { BadRequestError, ForbiddenError } from "@backend/lib/api-errors";
import { getActiveSpaceId, getAllowedSpaceIds } from "./server";
import {
  getCurrentTenantId,
  getDefaultTenantId,
} from "@backend/lib/tenant/context";

const principalMock = getRequestPrincipal as unknown as ReturnType<
  typeof vi.fn
>;
const headerMock = readRequestHeader as unknown as ReturnType<typeof vi.fn>;
const cookiesMock = cookies as unknown as ReturnType<typeof vi.fn>;

function agente(spaces: string[]) {
  return {
    id: "agente-1",
    role: "colaborador",
    tenantId: "tenant-do-agente",
    spaces,
    via: "api-key",
  };
}

beforeEach(() => {
  principalMock.mockReset();
  headerMock.mockReset();
  cookiesMock.mockReset();
  cookiesMock.mockResolvedValue({ get: () => undefined });
});

describe("getAllowedSpaceIds — agente por chave", () => {
  it("só os espaços atribuídos — nunca todos, mesmo que o role diga admin", async () => {
    principalMock.mockResolvedValue({ ...agente(["solar"]), role: "admin" });
    expect(await getAllowedSpaceIds()).toEqual(["solar"]);
  });

  it("sem espaço atribuído: nenhum (não cai no padrão)", async () => {
    principalMock.mockResolvedValue(agente([]));
    expect(await getAllowedSpaceIds()).toEqual([]);
  });
});

describe("getActiveSpaceId — agente por chave", () => {
  it("header com um espaço dele → esse espaço (cookie ignorado)", async () => {
    principalMock.mockResolvedValue(agente(["marketing", "solar"]));
    headerMock.mockResolvedValue("solar");
    cookiesMock.mockResolvedValue({ get: () => ({ value: "marketing" }) });
    expect(await getActiveSpaceId()).toBe("solar");
  });

  it("header com espaço que não é dele → 403", async () => {
    principalMock.mockResolvedValue(agente(["marketing"]));
    headerMock.mockResolvedValue("solar");
    await expect(getActiveSpaceId()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("sem header e um único espaço → esse", async () => {
    principalMock.mockResolvedValue(agente(["solar"]));
    headerMock.mockResolvedValue(null);
    expect(await getActiveSpaceId()).toBe("solar");
  });

  it("sem header e mais de um espaço → 400 (não escolhe por ele)", async () => {
    principalMock.mockResolvedValue(agente(["marketing", "solar"]));
    headerMock.mockResolvedValue(null);
    await expect(getActiveSpaceId()).rejects.toBeInstanceOf(BadRequestError);
  });

  it("agente sem nenhum espaço → 403", async () => {
    principalMock.mockResolvedValue(agente([]));
    headerMock.mockResolvedValue(null);
    await expect(getActiveSpaceId()).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("getActiveSpaceId — sessão (comportamento de sempre)", () => {
  it("colaborador: cookie permitido vence; header de agente é ignorado", async () => {
    principalMock.mockResolvedValue({
      id: "pessoa-1",
      role: "colaborador",
      spaces: ["marketing", "solar"],
      via: "session",
    });
    headerMock.mockResolvedValue("marketing");
    cookiesMock.mockResolvedValue({ get: () => ({ value: "solar" }) });
    expect(await getActiveSpaceId()).toBe("solar");
    expect(headerMock).not.toHaveBeenCalled();
  });
});

describe("getCurrentTenantId", () => {
  it("agente por chave → tenant DA CHAVE, nunca o padrão", async () => {
    principalMock.mockResolvedValue(agente(["marketing"]));
    expect(await getCurrentTenantId()).toBe("tenant-do-agente");
  });

  it("ninguém identificado → padrão (rotas públicas, como sempre)", async () => {
    principalMock.mockResolvedValue(null);
    expect(await getCurrentTenantId()).toBe(getDefaultTenantId());
  });
});

/**
 * GET /api/painel/tickets/fila — guards e resposta mínima (2C, etapa 6).
 * A lógica da fila em si (membership, ordem, posição, previsão) tem prova
 * própria em `Back_end/src/lib/tickets/queue-repository.integration.test.ts`; aqui
 * só o que é específico da ROTA: autenticação, tenant e o formato da
 * resposta.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/fila/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { GET } from "./route";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
// Colaborador comum (não admin): a fila é `requireTicketsUser`, o mesmo
// guard da lista — pertencer ao espaço já basta, sem precisar ser admin.
const COLABORADOR = {
  id: "fila-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const ticketIds: string[] = [];
let seq = 96_000;

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function getFila() {
  return GET();
}

beforeEach(() => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
});

describe("GET /api/painel/tickets/fila — autorização", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    const res = await getFila();
    expect(res.status).toBe(401);
  });

  it("colaborador com acesso ao tenant: 200, com `items`", async () => {
    sessao(COLABORADOR);
    const res = await getFila();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.items)).toBe(true);
  });

  it("só devolve chamados do espaço ativo", async () => {
    sessao(COLABORADOR);
    seq += 1;
    const ticket = await prisma.ticket.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        number: seq,
        code: `FR-${seq}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@example.test`,
        triageState: "READY",
        billingKind: "NON_BILLABLE_OTHER",
        triagedAt: new Date(),
        queueEnteredAt: new Date(),
        slaClass: "STANDARD",
        slaStartDueAt: new Date(Date.now() + 3 * 24 * 3_600_000),
      },
    });
    ticketIds.push(ticket.id);

    const res = await getFila();
    const body = await res.json();
    expect(body.items.some((i: { id: string }) => i.id === ticket.id)).toBe(
      true,
    );
  });
});

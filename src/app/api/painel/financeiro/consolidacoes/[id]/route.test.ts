import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ForbiddenError } from "@/lib/api-errors";

vi.mock("@/lib/financeiro/authz", () => ({ requireFinance: vi.fn() }));
vi.mock("@/lib/financeiro/consolidation", () => ({
  approveConsolidation: vi.fn(),
  executeConsolidation: vi.fn(),
  rejectConsolidation: vi.fn(),
  revertConsolidation: vi.fn(),
}));

import { requireFinance } from "@/lib/financeiro/authz";
import {
  approveConsolidation,
  executeConsolidation,
  rejectConsolidation,
  revertConsolidation,
} from "@/lib/financeiro/consolidation";
import { POST } from "./route";

const financeMock = requireFinance as unknown as ReturnType<typeof vi.fn>;
const spies = [
  approveConsolidation,
  executeConsolidation,
  rejectConsolidation,
  revertConsolidation,
] as unknown as Array<ReturnType<typeof vi.fn>>;

const ctx = { params: Promise.resolve({ id: "c1" }) };
const req = (body: unknown) =>
  new NextRequest("http://localhost/api/painel/financeiro/consolidacoes/c1", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const access = (user: Record<string, unknown>) => ({
  user: { id: "u1", name: "U", ...user },
  tenantId: "t1",
  space: { id: "marketing" },
  owner: false,
  master: false,
});

beforeEach(() => {
  financeMock.mockReset();
  spies.forEach((s) => s.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/painel/financeiro/consolidacoes/[id] — quem decide e emite", () => {
  it.each(["approve", "reject", "execute", "revert"])(
    "chave de agente recebe 403 em %s e nada é executado",
    async (action) => {
      financeMock.mockResolvedValue(access({ role: "admin", via: "api-key" }));
      const res = await POST(req({ action, reason: "x" }), ctx);
      expect(res.status).toBe(403);
      spies.forEach((s) => expect(s).not.toHaveBeenCalled());
    },
  );

  it.each(["approve", "reject", "execute", "revert"])(
    "colaborador recebe 403 em %s e nada é executado",
    async (action) => {
      financeMock.mockResolvedValue(
        access({ role: "colaborador", via: "session" }),
      );
      const res = await POST(req({ action, reason: "x" }), ctx);
      expect(res.status).toBe(403);
      spies.forEach((s) => expect(s).not.toHaveBeenCalled());
    },
  );

  it("quem não tem concessão financeira também é recusado antes de qualquer ação", async () => {
    financeMock.mockRejectedValue(new ForbiddenError());
    const res = await POST(req({ action: "approve" }), ctx);
    expect(res.status).toBe(403);
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
  });

  it("administrador por sessão aprova com o ator da sessão, sem valores do corpo", async () => {
    financeMock.mockResolvedValue(access({ role: "admin", via: "session" }));
    (
      approveConsolidation as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ outcome: "APPROVED" });
    const res = await POST(req({ action: "approve" }), ctx);
    expect(res.status).toBe(200);
    expect(approveConsolidation).toHaveBeenCalledWith(
      { tenantId: "t1", space: "marketing" },
      { id: "u1", name: "U" },
      "c1",
    );
    // Campo de valor no corpo é recusado (schema estrito).
    const bad = await POST(req({ action: "execute", totalCents: 1 }), ctx);
    expect(bad.status).toBe(400);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tickets/scope", () => ({
  requireTicketsAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
}));
vi.mock("@backend/lib/tickets/closure-repository", () => ({
  decideClosureAsManager: vi.fn(),
}));
vi.mock("@backend/lib/tickets/closure-notify", () => ({
  sendClosureCompletedEmail: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { decideClosureAsManager } from "@backend/lib/tickets/closure-repository";
import { sendClosureCompletedEmail } from "@backend/lib/tickets/closure-notify";
import { POST } from "./route";

const guard = vi.mocked(requireTicketsAdmin);
const decide = vi.mocked(decideClosureAsManager);

function call(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/painel/tickets/t1/encerramento", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "t1" }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  guard.mockResolvedValue({ id: "u1", role: "admin" } as never);
});

describe("POST /api/painel/tickets/[id]/encerramento", () => {
  it("sem papel de admin dos Tickets (ex.: Financeiro): 403, nada decidido", async () => {
    guard.mockRejectedValue(new ForbiddenError("Sem acesso"));
    const res = await call({ decision: "CLOSE", justification: "Motivo." });
    expect(res.status).toBe(403);
    expect(decide).not.toHaveBeenCalled();
  });

  it("corpo com campo extra é recusado (strict)", async () => {
    const res = await call({
      decision: "CLOSE",
      justification: "Motivo.",
      status: "CLOSED",
    });
    expect(res.status).toBe(400);
    expect(decide).not.toHaveBeenCalled();
  });

  it("encerrar: escopo do espaço ativo, ator da sessão e aviso ao solicitante", async () => {
    decide.mockResolvedValue({
      outcome: "CLOSED",
      ticketId: "t1",
      cycleId: "c1",
      closedAt: new Date(),
    });
    const res = await call({
      decision: "CLOSE",
      justification: "Cliente confirmou.",
    });
    expect(res.status).toBe(200);
    expect(decide).toHaveBeenCalledWith({
      ticketId: "t1",
      space: "myfamily",
      decision: "CLOSE",
      justification: "Cliente confirmou.",
      actorId: "u1",
    });
    expect(sendClosureCompletedEmail).toHaveBeenCalledWith("c1");
  });

  it("confirmar reabertura não envia aviso de encerramento", async () => {
    decide.mockResolvedValue({
      outcome: "REOPEN_CONFIRMED",
      ticketId: "t1",
      cycleId: "c1",
    });
    const res = await call({ decision: "CONFIRM_REOPEN" });
    expect(res.status).toBe(200);
    expect(sendClosureCompletedEmail).not.toHaveBeenCalled();
  });
});

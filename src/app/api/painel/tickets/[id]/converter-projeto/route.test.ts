import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ForbiddenError } from "@backend/lib/api-errors";

vi.mock("@backend/lib/tickets/scope", () => ({ requireTicketsAdmin: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
}));
vi.mock("@backend/lib/tickets/closure-repository", () => ({
  convertTicketToProject: vi.fn(),
}));

import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { convertTicketToProject } from "@backend/lib/tickets/closure-repository";
import { POST } from "./route";

const adminMock = requireTicketsAdmin as unknown as ReturnType<typeof vi.fn>;
const convertMock = convertTicketToProject as unknown as ReturnType<
  typeof vi.fn
>;
const ctx = { params: Promise.resolve({ id: "tk1" }) };
const req = () =>
  new NextRequest("http://localhost/api/painel/tickets/tk1/converter-projeto", {
    method: "POST",
  });

beforeEach(() => {
  adminMock.mockReset();
  convertMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  adminMock.mockResolvedValue({ id: "admin-1" });
  convertMock.mockResolvedValue({
    outcome: "CONVERTED",
    ticketId: "tk1",
    projectPlanId: "p1",
  });
});

describe("POST /api/painel/tickets/[id]/converter-projeto", () => {
  it("recusa quem não é admin dos Tickets (inclui chave de agente)", async () => {
    adminMock.mockRejectedValue(new ForbiddenError());
    const res = await POST(req(), ctx);
    expect(res.status).toBe(403);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("converte no espaço ativo, com o ator da sessão e sem valores do cliente", async () => {
    const res = await POST(req(), ctx);
    expect(res.status).toBe(200);
    expect(convertMock).toHaveBeenCalledWith({
      ticketId: "tk1",
      space: "myfamily",
      actorId: "admin-1",
    });
    expect(await res.json()).toMatchObject({
      outcome: "CONVERTED",
      projectPlanId: "p1",
    });
  });
});

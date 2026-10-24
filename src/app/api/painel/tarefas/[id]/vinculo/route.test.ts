import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ForbiddenError } from "@backend/lib/api-errors";

vi.mock("@backend/lib/auth-guard", () => ({ requireAdmin: vi.fn() }));
vi.mock("@backend/lib/tarefas/link", () => ({ linkTaskToWorkItem: vi.fn() }));

import { requireAdmin } from "@backend/lib/auth-guard";
import { linkTaskToWorkItem } from "@backend/lib/tarefas/link";
import { POST } from "./route";

const adminMock = requireAdmin as unknown as ReturnType<typeof vi.fn>;
const linkMock = linkTaskToWorkItem as unknown as ReturnType<typeof vi.fn>;

const req = (body: unknown) =>
  new NextRequest("http://localhost/api/painel/tarefas/t1/vinculo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = { params: Promise.resolve({ id: "t1" }) };

beforeEach(() => {
  adminMock.mockReset();
  linkMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  adminMock.mockResolvedValue({ id: "admin-1", name: "Admin" });
  linkMock.mockResolvedValue({
    taskId: "t1",
    ticketId: null,
    projectPlanId: "p1",
  });
});

describe("POST /api/painel/tarefas/[id]/vinculo", () => {
  it("só administrador por sessão: recusa com 403 e não vincula", async () => {
    adminMock.mockRejectedValue(new ForbiddenError());
    const res = await POST(req({ projectPlanId: "p1" }), ctx);
    expect(res.status).toBe(403);
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("exige exatamente um destino", async () => {
    expect((await POST(req({}), ctx)).status).toBe(400);
    expect(
      (await POST(req({ ticketId: "a", projectPlanId: "b" }), ctx)).status,
    ).toBe(400);
    expect(linkMock).not.toHaveBeenCalled();
  });

  it("vincula com o ator da sessão (nunca do corpo)", async () => {
    const res = await POST(
      req({ projectPlanId: "p1", actorId: "forjado" }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(linkMock).toHaveBeenCalledWith(
      "t1",
      { projectPlanId: "p1" },
      { id: "admin-1", name: "Admin" },
    );
  });
});

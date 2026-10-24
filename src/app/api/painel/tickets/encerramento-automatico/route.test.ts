import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ForbiddenError } from "@backend/lib/api-errors";

vi.mock("@backend/lib/tickets/scope", () => ({ requireTicketsOwner: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
}));
vi.mock("@backend/lib/tickets/form-config", () => ({
  getTicketForm: vi.fn().mockReturnValue({ id: "form" }),
}));
vi.mock("@backend/lib/tickets/closure-auto-config", () => ({
  getClosureAutoConfig: vi.fn(),
  saveClosureAutoConfig: vi.fn(),
}));

import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import {
  getClosureAutoConfig,
  saveClosureAutoConfig,
} from "@backend/lib/tickets/closure-auto-config";
import { GET, PUT } from "./route";

const ownerMock = requireTicketsOwner as unknown as ReturnType<typeof vi.fn>;
const saveMock = saveClosureAutoConfig as unknown as ReturnType<typeof vi.fn>;
const getMock = getClosureAutoConfig as unknown as ReturnType<typeof vi.fn>;

const put = (body: unknown) =>
  new NextRequest(
    "http://localhost/api/painel/tickets/encerramento-automatico",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

beforeEach(() => {
  ownerMock.mockReset();
  saveMock.mockReset();
  getMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  ownerMock.mockResolvedValue({ tenantId: "t1", user: { id: "u1" } });
});

describe("/api/painel/tickets/encerramento-automatico", () => {
  it("quem não é dono da conta recebe 403 e nada é lido nem gravado", async () => {
    ownerMock.mockRejectedValue(new ForbiddenError());
    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ enabled: false }))).status).toBe(403);
    expect(getMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("grava no tenant do guard e no espaço ativo, com o ator da sessão", async () => {
    saveMock.mockResolvedValue({
      enabled: true,
      windowHours: 72,
      businessHoursOnly: false,
      reminderEnabled: true,
    });
    const res = await PUT(
      put({ windowHours: 72, businessHoursOnly: false, reminderEnabled: true }),
    );
    expect(res.status).toBe(200);
    expect(saveMock).toHaveBeenCalledWith(
      "t1",
      "myfamily",
      { windowHours: 72, businessHoursOnly: false, reminderEnabled: true },
      "u1",
    );
  });

  it("recusa campos fora do contrato (tenant, space, valores)", async () => {
    const res = await PUT(put({ tenantId: "outro", enabled: true }));
    expect(res.status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });
});

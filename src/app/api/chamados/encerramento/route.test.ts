import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tickets/closure-repository", () => ({
  respondToClosure: vi.fn(),
}));
vi.mock("@backend/lib/tickets/closure-notify", () => ({
  sendClosureCompletedEmail: vi.fn(),
  notifyClosureContested: vi.fn(),
}));

import { respondToClosure } from "@backend/lib/tickets/closure-repository";
import {
  notifyClosureContested,
  sendClosureCompletedEmail,
} from "@backend/lib/tickets/closure-notify";
import { POST } from "./route";

const respond = vi.mocked(respondToClosure);
const TOKEN = "a".repeat(64);
let ip = 0;

function req(body: unknown): NextRequest {
  ip += 1;
  return new NextRequest("http://localhost/api/chamados/encerramento", {
    method: "POST",
    headers: { "x-forwarded-for": `10.0.0.${ip}` },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/chamados/encerramento", () => {
  it("400 para corpo inválido — nunca chega ao repositório", async () => {
    const res = await POST(req({ token: "curto", action: "ACCEPT" }));
    expect(res.status).toBe(400);
    expect(respond).not.toHaveBeenCalled();
  });

  it("aceite: 200 e aviso de encerramento depois do commit", async () => {
    respond.mockResolvedValue({
      outcome: "ACCEPTED",
      ticketId: "t1",
      cycleId: "c1",
      closedAt: new Date(),
    });
    const res = await POST(req({ token: TOKEN, action: "ACCEPT" }));
    expect(res.status).toBe(200);
    expect(sendClosureCompletedEmail).toHaveBeenCalledWith("c1");
    expect(notifyClosureContested).not.toHaveBeenCalled();
  });

  it("contestação: 200 e aviso interno", async () => {
    respond.mockResolvedValue({
      outcome: "CONTESTED",
      ticketId: "t1",
      cycleId: "c1",
      contestedAt: new Date(),
      reopenSlaDueAt: null,
    });
    const res = await POST(
      req({ token: TOKEN, action: "CONTEST", reason: "Faltou ajustar." }),
    );
    expect(res.status).toBe(200);
    expect(notifyClosureContested).toHaveBeenCalledWith("c1");
  });

  it("todo estado inválido é 409 — o status não revela se o token existe", async () => {
    for (const outcome of [
      "NOT_FOUND",
      "ANSWERED",
      "CLOSED",
      "EXPIRED",
      "SUPERSEDED",
    ] as const) {
      respond.mockResolvedValue({ outcome });
      const res = await POST(req({ token: TOKEN, action: "ACCEPT" }));
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(JSON.stringify(json)).not.toContain(TOKEN);
    }
    expect(sendClosureCompletedEmail).not.toHaveBeenCalled();
  });

  it("rate limit por IP", async () => {
    respond.mockResolvedValue({ outcome: "NOT_FOUND" });
    const mesmoIp = () =>
      new NextRequest("http://localhost/api/chamados/encerramento", {
        method: "POST",
        headers: { "x-forwarded-for": "10.9.9.9" },
        body: JSON.stringify({ token: TOKEN, action: "ACCEPT" }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await POST(mesmoIp())).status);
    expect(statuses).toContain(429);
  });
});

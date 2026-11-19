import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const logWarn = vi.hoisted(() =>
  vi.fn<(input: unknown) => Promise<void>>(async () => {}),
);
vi.mock("@backend/lib/observability/logger", () => ({ logWarn }));

import { resetSlowReports } from "@backend/lib/observability/slow";
import { slowRequestMiddleware } from "./slow-request.middleware";

function run(ms: number, url = "/api/painel/crm/negocios/abc?token=x") {
  const ticks = [BigInt(0), BigInt(Math.round(ms * 1e6))];
  vi.spyOn(process.hrtime, "bigint").mockImplementation(() => ticks.shift()!);
  const res = Object.assign(new EventEmitter(), { statusCode: 200 });
  const req = {
    method: "GET",
    baseUrl: "/api/painel/crm",
    route: { path: "/negocios/:id" },
    originalUrl: url,
  };
  const next = vi.fn();
  slowRequestMiddleware(req as never, res as never, next);
  expect(next).toHaveBeenCalledOnce();
  res.emit("finish");
}

beforeEach(() => {
  vi.restoreAllMocks();
  logWarn.mockClear();
  resetSlowReports();
});

describe("slowRequestMiddleware (Feature-045.10)", () => {
  it("rota acima de 1 s vira WARN com o padrão da rota, sem query string", () => {
    run(1_500);
    expect(logWarn).toHaveBeenCalledOnce();
    const entry = logWarn.mock.calls[0][0] as unknown as {
      action: string;
      path: string;
      metadata: { ms: number };
    };
    expect(entry).toMatchObject({
      action: "slow_route",
      path: "/api/painel/crm/negocios/:id",
      metadata: { ms: 1500 },
    });
    expect(JSON.stringify(entry)).not.toContain("token");
  });

  it("rota rápida não registra; a mesma rota lenta avisa uma vez por minuto", () => {
    run(200);
    expect(logWarn).not.toHaveBeenCalled();
    run(1_200);
    run(1_300);
    expect(logWarn).toHaveBeenCalledOnce();
  });
});

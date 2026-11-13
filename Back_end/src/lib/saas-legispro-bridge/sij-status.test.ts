import { describe, expect, it, vi } from "vitest";
import { fetchLegisproSijStatus } from "./client";

const config = { baseUrl: "https://legispro.test", secret: "s" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("status do SIJ pela ponte", () => {
  it("sem ponte configurada não chama nada", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchLegisproSijStatus(null, fetchImpl)).toEqual({
      kind: "bridge_off",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("chama a rota com o segredo e devolve só o status", async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        ok: true,
        sij: { configured: true, check: "ok", sampleTotal: 6 },
      }),
    );
    expect(
      await fetchLegisproSijStatus(
        config,
        fetchImpl as unknown as typeof fetch,
      ),
    ).toEqual({
      kind: "ok",
      sij: { configured: true, check: "ok", sampleTotal: 6 },
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://legispro.test/api/platform/sij/status");
    expect((init.headers as Record<string, string>)["x-platform-secret"]).toBe(
      "s",
    );
  });

  it("recusa e falha de rede viram estados, nunca exceção", async () => {
    expect(
      await fetchLegisproSijStatus(config, (async () =>
        json({ ok: false }, 401)) as unknown as typeof fetch),
    ).toEqual({ kind: "rejected", status: 401 });
    expect(
      await fetchLegisproSijStatus(config, (async () => {
        throw new Error("rede");
      }) as unknown as typeof fetch),
    ).toEqual({ kind: "unreachable" });
  });
});

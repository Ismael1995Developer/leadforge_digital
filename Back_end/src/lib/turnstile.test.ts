import { describe, expect, it } from "vitest";
import { checkTurnstile } from "./turnstile";

const reply = (body: unknown, ok = true) =>
  (async () => ({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
  })) as unknown as typeof fetch;

const base = {
  secret: "segredo-de-teste",
  expectedHostnames: ["leadforgedigital.com.br"],
};

describe("Turnstile com motivo da recusa (Feature-036)", () => {
  it("token válido passa na primeira tentativa (siteverify dublê)", async () => {
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({ success: true, hostname: "leadforgedigital.com.br" }),
      }),
    ).toEqual({ ok: true });
  });

  it("www e sem www são o mesmo site", async () => {
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({
          success: true,
          hostname: "www.leadforgedigital.com.br",
        }),
      }),
    ).toEqual({ ok: true });
  });

  it("vencido ou já usado pede outra verificação", async () => {
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({
          success: false,
          "error-codes": ["timeout-or-duplicate"],
        }),
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("recusado e de outro domínio não passam", async () => {
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({
          success: false,
          "error-codes": ["invalid-input-response"],
        }),
      }),
    ).toEqual({ ok: false, reason: "invalid" });
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({ success: true, hostname: "outro.site" }),
      }),
    ).toEqual({ ok: false, reason: "hostname" });
  });

  it("siteverify fora ou lento: indisponível (tentar de novo)", async () => {
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: reply({}, false),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    const lento = (async (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("abort")),
        ),
      )) as unknown as typeof fetch;
    expect(
      await checkTurnstile("tok", undefined, {
        ...base,
        fetchFn: lento,
        timeoutMs: 20,
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
  });

  it("sem token é recusado; sem segredo configurado não bloqueia", async () => {
    expect(await checkTurnstile(undefined, undefined, base)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(
      await checkTurnstile(undefined, undefined, { secret: undefined }),
    ).toEqual({ ok: true });
  });
});

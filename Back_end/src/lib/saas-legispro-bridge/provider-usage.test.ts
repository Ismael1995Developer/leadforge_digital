/**
 * Contrato de consumo do LegisPro (Feature-068.1). O exemplo é o MESMO arquivo
 * que o LegisPro compara com a saída real da rota. Sem rede e sem banco.
 */
import { describe, expect, it, vi } from "vitest";
import example from "./__fixtures__/provider-usage-v1.example.json";
import { fetchLegisproProviderUsage, fetchLegisproTenantUsage } from "./client";
import {
  parseLegisproPlatformUsage,
  parseLegisproTenantUsage,
} from "./provider-usage";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const platform = (change: (sij: Json, body: Json) => void = () => {}) => {
  const body = structuredClone(example.platform) as Json;
  change(body.providers[0], body);
  return body;
};

describe("parser do consumo", () => {
  it("aceita o exemplo do contrato sem perder nada", () => {
    expect(parseLegisproPlatformUsage(example.platform)).toEqual(
      example.platform,
    );
    expect(parseLegisproTenantUsage(example.tenant)).toEqual(example.tenant);
  });

  it("não medido continua nulo, e dia parado continua zero", () => {
    const sij = parseLegisproPlatformUsage(example.platform)!.providers[0];
    expect(sij.days.map((d) => [d.measurement, d.calls])).toEqual([
      ["MEASURED", 2],
      ["PARTIAL", 5],
      ["UNAVAILABLE", null],
      ["MEASURED", 0],
    ]);
  });

  it.each<[string, (sij: Json, body: Json) => void]>([
    ["campo a mais (texto livre)", (s) => (s.errorMessage = "texto")],
    ["campo a mais no dia", (s) => (s.days[0].oab = "RS 1")],
    ["outra versão", (_s, b) => (b.version = 2)],
    ["motivo desconhecido", (s) => (s.days[1].reasons = ["OUTRO"])],
    ["indisponível com zero", (s) => (s.days[2].calls = 0)],
    ["medido sem número", (s) => (s.days[0].calls = null)],
    ["parcial sem motivo", (s) => (s.days[1].reasons = [])],
    ["gatilhos que não fecham", (s) => (s.days[0].callsByTrigger.retro = 9)],
    [
      "total diferente da soma dos dias",
      (s) => {
        s.totals.calls = 12; // retroativo somado duas vezes
        s.totals.callsByTrigger.retro = 10;
      },
    ],
    ["mais inscrições do que vínculos", (s) => (s.oabs.activeDistinct = 4)],
    ["negativo", (s) => (s.days[0].pages = -1)],
    ["dia faltando", (s) => s.days.pop()],
    ["dia repetido", (s) => (s.days[3].day = "2026-12-03")],
    ["provedor repetido", (_s, b) => (b.providers[1] = b.providers[0])],
  ])("recusa o pacote inteiro: %s", (_name, change) => {
    expect(parseLegisproPlatformUsage(platform(change))).toBeNull();
  });

  it("não troca um escopo pelo outro", () => {
    expect(parseLegisproPlatformUsage(example.tenant)).toBeNull();
    expect(parseLegisproTenantUsage(example.platform)).toBeNull();
    expect(parseLegisproPlatformUsage(null)).toBeNull();
  });

  it("escritório nunca traz chamadas rateadas", () => {
    const body = structuredClone(example.tenant) as Json;
    body.providers[0].calls = 3;
    expect(parseLegisproTenantUsage(body)).toBeNull();
  });
});

describe("cliente da ponte", () => {
  const config = { baseUrl: "https://legispro.exemplo.test", secret: "s" };
  const period = example.platform.period;
  const reply = (body: unknown, status = 200) =>
    vi.fn<typeof fetch>(async () => Response.json(body, { status }));

  it("consulta o período com o segredo só no cabeçalho", async () => {
    const fetchImpl = reply(example.platform);
    const result = await fetchLegisproProviderUsage(config, period, fetchImpl);
    expect(result).toEqual({ kind: "ok", usage: example.platform });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "https://legispro.exemplo.test/api/platform/providers/v1/usage?from=2026-12-01&to=2026-12-04",
    );
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ "x-platform-secret": "s" });
  });

  it("escritório: envia só o slug", async () => {
    const fetchImpl = reply(example.tenant);
    const result = await fetchLegisproTenantUsage(
      config,
      "org-exemplo",
      period,
      fetchImpl,
    );
    expect(result.kind).toBe("ok");
    expect(String(fetchImpl.mock.calls[0][0])).toMatch(
      /&tenantSlug=org-exemplo$/,
    );
  });

  it("nunca lança e nunca inventa número", async () => {
    const run = (fetchImpl: typeof fetch, p = period) =>
      fetchLegisproProviderUsage(config, p, fetchImpl);
    expect(await fetchLegisproProviderUsage(null, period)).toEqual({
      kind: "bridge_off",
    });
    // LegisPro antigo, sem a rota.
    expect(await run(reply({ ok: false }, 404))).toEqual({
      kind: "rejected",
      status: 404,
    });
    expect(await run(reply({ ok: true }))).toEqual({
      kind: "rejected",
      status: 422,
    });
    expect(
      await run(reply(example.platform), { ...period, to: "2026-12-05" }),
    ).toEqual({ kind: "rejected", status: 422 });
    expect(
      await run(
        vi.fn<typeof fetch>(async () => {
          throw new Error("rede");
        }),
      ),
    ).toEqual({ kind: "unreachable" });
  });
});

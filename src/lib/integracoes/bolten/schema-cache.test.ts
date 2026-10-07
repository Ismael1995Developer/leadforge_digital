import { describe, expect, it, vi } from "vitest";
import type { BoltenClient } from "./client";
import { BoltenError } from "./errors";
import {
  BOLTEN_SCHEMA_TTL_MS,
  BoltenSchemaCache,
  boltenSchemaLoader,
  type BoltenSchemaLoader,
} from "./schema-cache";
import type { BoltenEntitySchema } from "./schemas";

const COMPONENT_A = "8cf22145-0380-41f9-a235-1bdefbf22a35";
const COMPONENT_B = "4b646f9b-edc5-4314-9219-519f8c0838a8";

function schemaNamed(name: string): BoltenEntitySchema {
  return {
    attributes: [
      {
        id: "11111111-2222-3333-4444-555555555555",
        name,
        contentType: "string",
        visibility: "show",
        mask: undefined,
        availableValues: ["a", "b"],
        exampleValue: undefined,
      },
    ],
  };
}

function setup(options: { maxEntries?: number } = {}) {
  let t = 0;
  const load = vi.fn<BoltenSchemaLoader>(async (kind, componentId) =>
    schemaNamed(`${kind}:${componentId}`),
  );
  const cache = new BoltenSchemaCache(load, { now: () => t, ...options });
  return {
    cache,
    load,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("BoltenSchemaCache", () => {
  it("a primeira chamada busca na Bolten e a segunda usa o cache", async () => {
    const { cache, load } = setup();
    const first = await cache.get("contacts", COMPONENT_A);
    const second = await cache.get("contacts", COMPONENT_A);

    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("contacts", COMPONENT_A);
    expect(second).toBe(first);
  });

  it("TTL de 1 h: vencido, busca de novo", async () => {
    const { cache, load, advance } = setup();
    expect(BOLTEN_SCHEMA_TTL_MS).toBe(3_600_000);
    await cache.get("contacts", COMPONENT_A);

    advance(BOLTEN_SCHEMA_TTL_MS - 1);
    await cache.get("contacts", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(1);

    advance(1);
    await cache.get("contacts", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("componentes diferentes e tipos diferentes não dividem entrada", async () => {
    const { cache, load } = setup();
    const a = await cache.get("contacts", COMPONENT_A);
    const b = await cache.get("contacts", COMPONENT_B);
    const aOpp = await cache.get("opportunities", COMPONENT_A);

    expect(load).toHaveBeenCalledTimes(3);
    expect(a.attributes[0].name).toBe(`contacts:${COMPONENT_A}`);
    expect(b.attributes[0].name).toBe(`contacts:${COMPONENT_B}`);
    expect(aOpp.attributes[0].name).toBe(`opportunities:${COMPONENT_A}`);
  });

  it("o mesmo id em maiúsculas é a mesma entrada", async () => {
    const { cache, load } = setup();
    await cache.get("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_A.toUpperCase());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("chamadas simultâneas da mesma chave fazem uma carga só", async () => {
    const { cache, load } = setup();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => cache.get("opportunities", COMPONENT_A)),
    );
    expect(load).toHaveBeenCalledTimes(1);
    for (const result of results) expect(result).toBe(results[0]);
  });

  it("falha não fica em cache: a próxima chamada tenta de novo", async () => {
    const { cache, load } = setup();
    load.mockRejectedValueOnce(
      new BoltenError({ code: "TIMEOUT", retryable: true }),
    );

    await expect(cache.get("contacts", COMPONENT_A)).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    await expect(cache.get("contacts", COMPONENT_A)).resolves.toBeDefined();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("id inválido é recusado sem chamar a Bolten", async () => {
    const { cache, load } = setup();
    for (const id of ["", "123", "../../x", `${COMPONENT_A}/schema`]) {
      await expect(cache.get("contacts", id)).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
      });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("invalida uma entrada, um tipo inteiro ou tudo", async () => {
    const { cache, load } = setup();
    await cache.get("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_B);
    await cache.get("opportunities", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(3);

    cache.invalidate("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_B);
    expect(load).toHaveBeenCalledTimes(4);

    cache.invalidate("contacts");
    await cache.get("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_B);
    await cache.get("opportunities", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(6);

    cache.invalidate();
    await cache.get("opportunities", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(7);
  });

  it("invalidar durante a carga não deixa o schema antigo voltar ao cache", async () => {
    const { cache, load } = setup();
    let release: (value: BoltenEntitySchema) => void = () => {};
    load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const pending = cache.get("contacts", COMPONENT_A);
    cache.invalidate("contacts", COMPONENT_A);
    release(schemaNamed("antigo"));
    expect((await pending).attributes[0].name).toBe("antigo");

    const fresh = await cache.get("contacts", COMPONENT_A);
    expect(fresh.attributes[0].name).toBe(`contacts:${COMPONENT_A}`);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("devolve o schema congelado — quem recebe não altera o de outro", async () => {
    const { cache } = setup();
    const schema = await cache.get("contacts", COMPONENT_A);
    expect(Object.isFrozen(schema)).toBe(true);
    expect(Object.isFrozen(schema.attributes)).toBe(true);
    expect(Object.isFrozen(schema.attributes[0])).toBe(true);
    expect(Object.isFrozen(schema.attributes[0].availableValues)).toBe(true);
  });

  it("respeita o teto de entradas descartando a mais antiga", async () => {
    const { cache, load } = setup({ maxEntries: 2 });
    await cache.get("contacts", COMPONENT_A);
    await cache.get("contacts", COMPONENT_B);
    await cache.get("opportunities", COMPONENT_A);
    // contacts:A foi descartada; contacts:B e opportunities:A seguem em cache.
    await cache.get("contacts", COMPONENT_B);
    await cache.get("opportunities", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(3);
    await cache.get("contacts", COMPONENT_A);
    expect(load).toHaveBeenCalledTimes(4);
  });
});

describe("boltenSchemaLoader", () => {
  it("cada tipo lê do endpoint de schema certo", async () => {
    const client = {
      getContactsSchema: vi.fn(async () => schemaNamed("contato")),
      getOpportunitiesSchema: vi.fn(async () => schemaNamed("oportunidade")),
    };
    const load = boltenSchemaLoader(client as unknown as BoltenClient);

    await load("contacts", COMPONENT_A);
    await load("opportunities", COMPONENT_B);

    expect(client.getContactsSchema).toHaveBeenCalledWith(COMPONENT_A);
    expect(client.getOpportunitiesSchema).toHaveBeenCalledWith(COMPONENT_B);
  });
});

import { describe, expect, it } from "vitest";
import {
  EMPTY_ACCESS_FILTERS,
  NO_CLIENT,
  accessClientOptions,
  filterAccesses,
  hasActiveAccessFilters,
  type AccessViewFilters,
} from "./filters";
import type { AccessDTO } from "./types";

function acesso(overrides: Partial<AccessDTO>): AccessDTO {
  return {
    id: overrides.id ?? "a",
    platform: "Bling",
    identifier: null,
    holder: null,
    clientId: null,
    clientName: null,
    status: "ACTIVE",
    hasPassword: false,
    ...overrides,
  } as AccessDTO;
}

const LISTA: AccessDTO[] = [
  acesso({
    id: "1",
    platform: "B2B Itália",
    identifier: "suporte@myfamilybrasil.com",
    holder: "Suporte",
    hasPassword: true,
  }),
  acesso({
    id: "2",
    platform: "Bling Fortaleza - Francisco Ribeiro",
    identifier: "francisco@myfamilyfort",
    holder: "Francisco Ribeiro",
    clientId: "c1",
    clientName: "MyFamily Fortaleza",
    hasPassword: true,
  }),
  acesso({
    id: "3",
    platform: "Bling Guarulhos - Jennifer",
    identifier: "Jenniferadm02",
    clientId: "c2",
    clientName: "MyFamily Guarulhos",
    status: "PENDING",
  }),
  acesso({
    id: "4",
    platform: "Meta Ads",
    status: "REQUESTED",
    clientId: "c1",
    clientName: "MyFamily Fortaleza",
  }),
  acesso({ id: "5", platform: "Hospedagem", status: "REVOKED" }),
];

const filtro = (f: Partial<AccessViewFilters>) => ({
  ...EMPTY_ACCESS_FILTERS,
  ...f,
});
const ids = (list: AccessDTO[]) => list.map((a) => a.id);

describe("filterAccesses", () => {
  it("sem filtro devolve tudo", () => {
    expect(ids(filterAccesses(LISTA, EMPTY_ACCESS_FILTERS))).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
  });

  it("busca ignora maiúsculas e acentos", () => {
    expect(ids(filterAccesses(LISTA, filtro({ q: "ITALIA" })))).toEqual(["1"]);
  });

  it("busca varre plataforma, login, titular e cliente", () => {
    expect(ids(filterAccesses(LISTA, filtro({ q: "jenniferadm" })))).toEqual([
      "3",
    ]);
    expect(ids(filterAccesses(LISTA, filtro({ q: "francisco" })))).toEqual([
      "2",
    ]);
    expect(ids(filterAccesses(LISTA, filtro({ q: "fortaleza" })))).toEqual([
      "2",
      "4",
    ]);
  });

  it("situação exata e 'em resolução' (mesma conta do card Pendentes)", () => {
    expect(ids(filterAccesses(LISTA, filtro({ status: "ACTIVE" })))).toEqual([
      "1",
      "2",
    ]);
    expect(ids(filterAccesses(LISTA, filtro({ status: "OPEN" })))).toEqual([
      "3",
      "4",
    ]);
  });

  it("cliente específico e 'sem cliente'", () => {
    expect(ids(filterAccesses(LISTA, filtro({ clientId: "c1" })))).toEqual([
      "2",
      "4",
    ]);
    expect(ids(filterAccesses(LISTA, filtro({ clientId: NO_CLIENT })))).toEqual(
      ["1", "5"],
    );
  });

  it("com e sem senha guardada", () => {
    expect(ids(filterAccesses(LISTA, filtro({ password: "with" })))).toEqual([
      "1",
      "2",
    ]);
    expect(ids(filterAccesses(LISTA, filtro({ password: "without" })))).toEqual(
      ["3", "4", "5"],
    );
  });

  it("filtros se combinam (E)", () => {
    expect(
      ids(
        filterAccesses(
          LISTA,
          filtro({ clientId: "c1", status: "ACTIVE", q: "bling" }),
        ),
      ),
    ).toEqual(["2"]);
  });
});

describe("accessClientOptions", () => {
  it("clientes distintos da lista, em ordem alfabética", () => {
    expect(accessClientOptions(LISTA)).toEqual([
      { id: "c1", name: "MyFamily Fortaleza" },
      { id: "c2", name: "MyFamily Guarulhos" },
    ]);
  });
});

describe("hasActiveAccessFilters", () => {
  it("espaço em branco na busca não conta como filtro", () => {
    expect(hasActiveAccessFilters(filtro({ q: "   " }))).toBe(false);
    expect(hasActiveAccessFilters(filtro({ password: "with" }))).toBe(true);
  });
});

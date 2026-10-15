import { describe, expect, it } from "vitest";
import { findInternalTermLeaks } from "./internal-terms";

describe("findInternalTermLeaks", () => {
  it("texto comercial limpo não aciona", () => {
    expect(
      findInternalTermLeaks([
        "Ajuste do checkout B2B",
        "MF-2026-0042 — Impressora fiscal",
        "Migração da API de pedidos",
      ]),
    ).toEqual([]);
  });

  it("detecta IA, agente, modelo e executor", () => {
    expect(findInternalTermLeaks(["Revisão feita por IA"])).toEqual(["IA"]);
    expect(findInternalTermLeaks(["Gerado pelo agente Claude"])).toEqual([
      "agente",
      "modelo-ferramenta",
    ]);
    expect(findInternalTermLeaks(["Horas HUMAN do projeto"])).toEqual([
      "executor",
    ]);
    expect(
      findInternalTermLeaks(["inteligência artificial no suporte"]),
    ).toEqual(["inteligencia-artificial"]);
  });

  it("nome de executor/agente do tenant é barrado; devolve só a categoria", () => {
    const out = findInternalTermLeaks(
      ["Correção feita pela Karine Silva"],
      ["Karine Silva"],
    );
    expect(out).toEqual(["nome-executor"]);
    expect(JSON.stringify(out)).not.toContain("Karine");
  });

  it("não confunde palavras comuns que contêm 'ia'", () => {
    expect(findInternalTermLeaks(["Auditoria de acessos e logística"])).toEqual(
      [],
    );
  });
});

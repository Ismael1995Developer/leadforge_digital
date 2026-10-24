import { describe, it, expect } from "vitest";
import {
  buildObjectServiceNames,
  buildObjectDescription,
  buildDeliverablesList,
  dedupeAndOrderClauses,
  renderServiceClausesBlock,
} from "./composicao";
import type { ProposalItem } from "@backend/lib/propostas/types";

function item(overrides: Partial<ProposalItem>): ProposalItem {
  return {
    kind: "service",
    refId: "svc-1",
    name: "Serviço",
    price: 100,
    ...overrides,
  };
}

describe("buildObjectServiceNames — nomes de todos os itens (não só o primeiro)", () => {
  it("sem itens, usa um nome genérico", () => {
    expect(buildObjectServiceNames([])).toBe("Serviço contratado");
  });

  it("um item só, usa o nome puro", () => {
    expect(buildObjectServiceNames([item({ name: "SEO" })])).toBe("SEO");
  });

  it("dois itens, une com 'e'", () => {
    const items = [item({ name: "SEO" }), item({ name: "Tráfego Pago" })];
    expect(buildObjectServiceNames(items)).toBe("SEO e Tráfego Pago");
  });

  it("três ou mais itens, vírgula entre os primeiros e 'e' no último", () => {
    const items = [
      item({ name: "SEO" }),
      item({ name: "Tráfego Pago" }),
      item({ name: "Gestão de Redes" }),
    ];
    expect(buildObjectServiceNames(items)).toBe(
      "SEO, Tráfego Pago e Gestão de Redes",
    );
  });
});

describe("buildObjectDescription — descrições de todos os itens", () => {
  it("ignora itens sem descrição", () => {
    const items = [
      item({ description: "Descrição A" }),
      item({ description: null }),
      item({ description: "Descrição B" }),
    ];
    expect(buildObjectDescription(items)).toBe("Descrição A\n\nDescrição B");
  });
});

describe("buildDeliverablesList — entregáveis de TODOS os itens", () => {
  it("sem entregáveis em nenhum item, retorna vazio", () => {
    expect(buildDeliverablesList([item({})])).toBe("");
  });

  it("agrega entregáveis de itens diferentes numa lista única", () => {
    const items = [
      item({ deliverables: [{ title: "Auditoria SEO" }] }),
      item({
        deliverables: [{ title: "Relatório mensal", description: "PDF" }],
      }),
    ];
    const result = buildDeliverablesList(items);
    expect(result).toContain("I. Auditoria SEO;");
    expect(result).toContain("II. Relatório mensal — PDF;");
  });
});

describe("dedupeAndOrderClauses — cláusula repetida em 2 serviços da mesma proposta", () => {
  it("mantém só a primeira ocorrência da mesma cláusula", () => {
    const attachments = [
      { clauseId: "c1", title: "LGPD", content: "...", order: 2 },
      { clauseId: "c2", title: "SLA", content: "...", order: 1 },
      { clauseId: "c1", title: "LGPD", content: "...", order: 5 },
    ];
    const result = dedupeAndOrderClauses(attachments);
    expect(result).toHaveLength(2);
  });

  it("ordena pelo campo order", () => {
    const attachments = [
      { clauseId: "c2", title: "SLA", content: "...", order: 5 },
      { clauseId: "c1", title: "LGPD", content: "...", order: 1 },
    ];
    const result = dedupeAndOrderClauses(attachments);
    expect(result.map((c) => c.clauseId)).toEqual(["c1", "c2"]);
  });
});

describe("renderServiceClausesBlock — texto final interpolado", () => {
  it("sem cláusulas, retorna vazio (não deixa placeholder quebrado)", () => {
    expect(renderServiceClausesBlock([])).toBe("");
  });

  it("título em caixa alta seguido do conteúdo, blocos separados por linha em branco", () => {
    const result = renderServiceClausesBlock([
      { title: "Confidencialidade e LGPD", content: "Texto da cláusula." },
      { title: "SLA de suporte", content: "Outro texto." },
    ]);
    expect(result).toBe(
      "CONFIDENCIALIDADE E LGPD\n\nTexto da cláusula.\n\nSLA DE SUPORTE\n\nOutro texto.",
    );
  });
});

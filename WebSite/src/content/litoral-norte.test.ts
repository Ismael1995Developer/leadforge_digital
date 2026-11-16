import { describe, expect, it } from "vitest";
import { servicoComPagina, TITULO_MAX } from "@backend/lib/site";
import { ESTADOS_ATENDIDOS, ONDE_ATENDEMOS } from "./atendimento";
import {
  PAGINAS_SERVICO_LOCAL,
  origemDoLead,
  pathServicoLocal,
  type PaginaServicoLocal,
} from "./litoral-norte";

/** O texto escrito da página (o gerado pelo template fica de fora). */
function conteudoDe(p: PaginaServicoLocal): string[] {
  return [
    p.h1,
    ...p.hero,
    p.contexto.titulo,
    ...p.contexto.paragrafos,
    p.calendario.titulo,
    ...p.calendario.fases.flatMap((f) => [f.objetivo, f.texto]),
    ...p.problemas.flatMap((x) => [x.problema, x.solucao]),
    ...p.beneficios.flatMap((x) => [x.titulo, x.texto]),
    ...p.segmentos.map((x) => x.texto),
    ...p.perguntas.flatMap((f) => [f.pergunta, f.resposta]),
  ];
}

const chave = (p: PaginaServicoLocal) => pathServicoLocal(p);

describe("páginas de serviço no Litoral Norte — SEO", () => {
  it("título cabe no resultado de busca e descrição tem tamanho útil", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(p.titulo.length, p.titulo).toBeLessThanOrEqual(TITULO_MAX);
      expect(p.descricao.length, p.descricao).toBeGreaterThanOrEqual(70);
      expect(p.descricao.length, p.descricao).toBeLessThanOrEqual(160);
    }
  });

  it("H1, título e descrição são únicos e citam a localidade", () => {
    for (const campo of ["h1", "titulo", "descricao"] as const) {
      const valores = PAGINAS_SERVICO_LOCAL.map((p) => p[campo]);
      expect(new Set(valores).size, campo).toBe(valores.length);
    }
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(p.h1, chave(p)).toContain(p.localidade.nome);
      expect(p.titulo, chave(p)).toContain(p.localidade.nome);
    }
  });

  it("a URL fica sob o hub do serviço, com slug simples", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(p.localidade.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(pathServicoLocal(p)).toBe(
        `${servicoComPagina(p.servico).path}/${p.localidade.slug}`,
      );
    }
    const paths = PAGINAS_SERVICO_LOCAL.map(pathServicoLocal);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("são exatamente as 15 aprovadas: 5 localidades × 3 serviços", () => {
    const combinacoes = PAGINAS_SERVICO_LOCAL.map(
      (p) => `${p.servico}:${p.localidade.slug}`,
    ).sort();
    const esperadas = [
      "capao-da-canoa",
      "imbe",
      "torres",
      "tramandai",
      "xangri-la",
    ]
      .flatMap((slug) => ["trafego", "sites", "crm"].map((s) => `${s}:${slug}`))
      .sort();
    expect(combinacoes).toEqual(esperadas);
  });

  it("a página tem todas as seções pedidas, com conteúdo", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(p.hero.length, chave(p)).toBeGreaterThanOrEqual(1);
      expect(p.contexto.paragrafos.length, chave(p)).toBeGreaterThanOrEqual(2);
      expect(p.calendario.fases.length, chave(p)).toBe(3);
      expect(p.problemas.length, chave(p)).toBeGreaterThanOrEqual(3);
      expect(p.beneficios.length, chave(p)).toBeGreaterThanOrEqual(3);
      expect(p.segmentos.length, chave(p)).toBeGreaterThanOrEqual(4);
      expect(p.perguntas.length, chave(p)).toBeGreaterThanOrEqual(4);
    }
  });

  it("a origem do lead no CRM diz o serviço e a cidade, sem ser cortada", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      const origem = origemDoLead(p);
      // A rota de leads guarda só os 80 primeiros caracteres da origem.
      expect(origem.length, origem).toBeLessThanOrEqual(80);
      expect(origem).toContain(p.localidade.nome);
    }
  });
});

describe("páginas de serviço no Litoral Norte — conteúdo verdadeiro", () => {
  it("nenhuma página alega presença física na cidade", () => {
    const alegacao =
      /\b(nosso escritório|nossa sede|nossa unidade|nossa loja|temos (um )?escritório|estamos localizad|equipe local)/i;
    for (const p of PAGINAS_SERVICO_LOCAL) {
      for (const texto of conteudoDe(p)) {
        expect(texto, chave(p)).not.toMatch(alegacao);
      }
      // Pergunta sobre escritório na cidade só com resposta negativa.
      for (const f of p.perguntas.filter((f) =>
        /escritório/i.test(f.pergunta),
      )) {
        expect(f.resposta.startsWith("Não."), f.pergunta).toBe(true);
      }
    }
  });

  it("atendimento descrito sem base em Caxias do Sul nem 'remoto' (Feature-034)", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      for (const texto of [p.titulo, p.descricao, ...conteudoDe(p)]) {
        expect(texto, chave(p)).not.toMatch(/Caxias do Sul|\bremot[oa]\b/i);
      }
    }
  });

  it("sem estatística nem preço inventados no texto", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      for (const texto of conteudoDe(p)) {
        expect(texto, chave(p)).not.toMatch(/%|R\$/);
      }
    }
  });

  it("Capão Novo entra nas páginas de Capão da Canoa, inclusive na área atendida", () => {
    const capao = PAGINAS_SERVICO_LOCAL.filter(
      (p) => p.localidade.slug === "capao-da-canoa",
    );
    expect(capao.length).toBeGreaterThan(0);
    for (const p of capao) {
      expect(conteudoDe(p).join(" "), chave(p)).toContain("Capão Novo");
      expect(p.localidade.areaServida).toContainEqual({
        "@type": "Place",
        name: "Capão Novo",
      });
    }
    // Capão Novo não ganha URL própria.
    expect(
      PAGINAS_SERVICO_LOCAL.some((p) => p.localidade.slug.includes("novo")),
    ).toBe(false);
  });

  it("todo balneário da área atendida aparece no texto da página", () => {
    for (const p of PAGINAS_SERVICO_LOCAL) {
      const texto = conteudoDe(p).join(" ");
      for (const area of p.localidade.areaServida) {
        if (area["@type"] !== "Place") continue;
        expect(texto, `${chave(p)}: ${area.name}`).toContain(area.name);
      }
    }
  });
});

describe("páginas de serviço no Litoral Norte — conteúdo próprio", () => {
  it("nenhum texto se repete entre páginas — nem trocando o nome do local", () => {
    const vistos = new Map<string, string>();
    const repetidos: string[] = [];
    for (const p of PAGINAS_SERVICO_LOCAL) {
      for (const texto of conteudoDe(p)) {
        const neutro = texto.split(p.localidade.nome).join("<LOCAL>");
        const dono = vistos.get(neutro);
        if (dono !== undefined && dono !== chave(p)) {
          repetidos.push(
            `${chave(p)} repete ${dono}: "${texto.slice(0, 70)}…"`,
          );
        }
        vistos.set(neutro, chave(p));
      }
    }
    expect(repetidos).toEqual([]);
  });

  // Paráfrase de página clonada escapa da comparação exata: aqui se mede a
  // fração de sequências de 6 palavras que duas páginas compartilham, com
  // os nomes de lugar neutralizados. Em 2026-10-20 o maior par era 0,076
  // (expressões como "a opção de localização Presença"); uma cópia trocando
  // só a cidade passa de 0,9.
  it("duas páginas não compartilham trechos longos (sobreposição < 15%)", () => {
    const lugares = [
      ...new Set(
        PAGINAS_SERVICO_LOCAL.flatMap((p) => [
          p.localidade.nome,
          ...p.localidade.areaServida.map((a) => a.name),
        ]),
      ),
    ].sort((a, b) => b.length - a.length);
    const trechos = (p: PaginaServicoLocal) => {
      let texto = conteudoDe(p).join(" ");
      for (const lugar of lugares) texto = texto.split(lugar).join("LOCAL");
      const palavras = texto
        .toLowerCase()
        .replace(/[^\p{L}\p{N} ]/gu, " ")
        .split(/\s+/)
        .filter(Boolean);
      const s = new Set<string>();
      for (let i = 0; i + 6 <= palavras.length; i++) {
        s.add(palavras.slice(i, i + 6).join(" "));
      }
      return s;
    };
    const todas = PAGINAS_SERVICO_LOCAL.map((p) => ({ p, s: trechos(p) }));
    const acima: string[] = [];
    for (let i = 0; i < todas.length; i++) {
      for (let j = i + 1; j < todas.length; j++) {
        const [a, b] = [todas[i].s, todas[j].s];
        let comum = 0;
        for (const t of a) if (b.has(t)) comum++;
        const fracao = comum / Math.min(a.size, b.size);
        if (fracao >= 0.15) {
          acima.push(
            `${chave(todas[i].p)} x ${chave(todas[j].p)}: ${fracao.toFixed(2)}`,
          );
        }
      }
    }
    expect(acima).toEqual([]);
  });

  it("não copia texto das páginas regionais de /atendimento", () => {
    const regionais = new Set<string>([
      ...ONDE_ATENDEMOS.intro,
      ...ESTADOS_ATENDIDOS.flatMap((e) => [
        ...e.intro,
        ...e.contexto.paragrafos,
        ...e.perguntas.map((f) => f.resposta),
        ...e.cidades.flatMap((c) => [
          ...c.intro,
          ...c.contexto.paragrafos,
          ...c.perguntas.map((f) => f.resposta),
        ]),
      ]),
    ]);
    for (const p of PAGINAS_SERVICO_LOCAL) {
      for (const texto of conteudoDe(p)) {
        expect(regionais.has(texto), texto.slice(0, 70)).toBe(false);
      }
    }
  });
});

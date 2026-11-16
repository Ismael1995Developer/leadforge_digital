/**
 * Conteúdo regional (landing pages por estado e capital) — regras que valem
 * para qualquer localidade nova: URLs só das cadastradas, texto próprio por
 * página (não só o nome trocado), os quatro serviços aplicados, atendimento
 * descrito no próprio local (sem "a distância" nem base em Caxias, Feature-034)
 * e nenhuma alegação de presença física.
 */

import { describe, expect, it } from "vitest";
import { TITULO_MAX } from "@backend/lib/site";
import {
  ESTADOS_ATENDIDOS,
  ONDE_ATENDEMOS,
  OUTRAS_FRENTES,
  REGIOES,
  encontrarCidade,
  encontrarEstado,
  estadosPorRegiao,
  metadataRegional,
  pathsRegionais,
  type CidadeAtendida,
  type EstadoAtendido,
} from "./atendimento";

type Pagina = (EstadoAtendido | CidadeAtendida) & {
  nomeLocal: string;
  /** Identifica a página (estado e capital podem ter o mesmo nome). */
  chave: string;
};

const paginas: Pagina[] = ESTADOS_ATENDIDOS.flatMap((estado) => [
  { ...estado, nomeLocal: estado.nome, chave: estado.uf },
  ...estado.cidades.map((cidade) => ({
    ...cidade,
    nomeLocal: cidade.nome,
    chave: `${estado.uf}/${cidade.slug}`,
  })),
]);

/** O conteúdo escrito da página (sem o `<title>`, que segue padrão de SEO). */
function conteudoDe(p: Pagina): string[] {
  return [
    p.h1,
    ...p.intro,
    p.contexto.titulo,
    ...p.contexto.paragrafos,
    ...p.aplicacoes.map((a) => a.texto),
    ...(p.atendimento ? [p.atendimento] : []),
    ...p.perguntas.flatMap((f) => [f.pergunta, f.resposta]),
  ];
}

/** As 27 unidades da federação e a capital de cada uma. */
const CAPITAIS: Record<string, string> = {
  ac: "rio-branco",
  al: "maceio",
  ap: "macapa",
  am: "manaus",
  ba: "salvador",
  ce: "fortaleza",
  df: "brasilia",
  es: "vitoria",
  go: "goiania",
  ma: "sao-luis",
  mt: "cuiaba",
  ms: "campo-grande",
  mg: "belo-horizonte",
  pa: "belem",
  pb: "joao-pessoa",
  pr: "curitiba",
  pe: "recife",
  pi: "teresina",
  rj: "rio-de-janeiro",
  rn: "natal",
  rs: "porto-alegre",
  ro: "porto-velho",
  rr: "boa-vista",
  sc: "florianopolis",
  sp: "sao-paulo",
  se: "aracaju",
  to: "palmas",
};

describe("URLs regionais", () => {
  it("todas as 27 unidades da federação, sem repetir", () => {
    const ufs = ESTADOS_ATENDIDOS.map((e) => e.uf);
    expect(new Set(ufs).size).toBe(ufs.length);
    expect([...ufs].sort()).toEqual(Object.keys(CAPITAIS).sort());
  });

  it("cada estado tem página da sua capital", () => {
    for (const [uf, capital] of Object.entries(CAPITAIS)) {
      expect(encontrarCidade(uf, capital), `${uf}/${capital}`).toBeDefined();
    }
  });

  it("além das capitais, só as cidades da Serra Gaúcha já publicadas", () => {
    const extras = ESTADOS_ATENDIDOS.flatMap((e) =>
      e.cidades
        .filter((c) => c.slug !== CAPITAIS[e.uf])
        .map((c) => `${e.uf}/${c.slug}`),
    );
    expect(extras.sort()).toEqual([
      "rs/bento-goncalves",
      "rs/caxias-do-sul",
      "rs/farroupilha",
    ]);
  });

  it("índice + 27 estados + 30 cidades, sem URL repetida", () => {
    const paths = pathsRegionais();
    expect(paths).toHaveLength(1 + 27 + 30);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths[0]).toBe("/atendimento");
  });

  it("segmentos minúsculos, sem acento e sem espaço", () => {
    for (const estado of ESTADOS_ATENDIDOS) {
      expect(estado.uf).toMatch(/^[a-z]{2}$/);
      for (const cidade of estado.cidades) {
        expect(cidade.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      }
    }
  });

  it("localidade desconhecida ou cidade sob o estado errado não existe", () => {
    expect(encontrarEstado("xx")).toBeUndefined();
    expect(encontrarCidade("rs", "pelotas")).toBeUndefined();
    expect(encontrarCidade("sp", "caxias-do-sul")).toBeUndefined();
    expect(encontrarCidade("RS", "caxias-do-sul")).toBeUndefined();
    expect(encontrarCidade("pe", "recife")?.cidade.nome).toBe("Recife");
  });

  it("regiões cobrem todos os estados, cada um em uma só", () => {
    const agrupados = estadosPorRegiao().flatMap((g) => g.estados);
    expect(agrupados).toHaveLength(ESTADOS_ATENDIDOS.length);
    expect(estadosPorRegiao().map((g) => g.regiao)).toEqual([...REGIOES]);
  });
});

describe("metadados próprios", () => {
  const todos = [
    { titulo: ONDE_ATENDEMOS.titulo, descricao: ONDE_ATENDEMOS.descricao },
    ...paginas,
  ];

  it("título, descrição e H1 únicos por página", () => {
    for (const campo of ["titulo", "descricao"] as const) {
      const valores = todos.map((p) => p[campo]);
      expect(new Set(valores).size).toBe(valores.length);
    }
    const h1s = [ONDE_ATENDEMOS.h1, ...paginas.map((p) => p.h1)];
    expect(new Set(h1s).size).toBe(h1s.length);
  });

  it("título cabe no resultado de busca e descrição tem tamanho útil", () => {
    for (const p of todos) {
      // Feature-034: o Google corta a descrição por volta de 155 caracteres,
      // e era justamente o fim (a frase do atendimento) que sumia ou afastava.
      expect(p.titulo.length, p.titulo).toBeLessThanOrEqual(TITULO_MAX);
      expect(p.descricao.length, p.descricao).toBeGreaterThanOrEqual(100);
      expect(p.descricao.length, p.descricao).toBeLessThanOrEqual(155);
    }
  });

  it("canonical aponta para a própria URL", () => {
    const meta = metadataRegional({
      titulo: "T",
      descricao: "D",
      path: "/atendimento/rs/farroupilha",
    });
    expect(meta.alternates?.canonical).toBe("/atendimento/rs/farroupilha");
    expect(meta.openGraph?.url).toBe("/atendimento/rs/farroupilha");
  });

  it("a marca só entra no <title> quando cabe nos 60 caracteres", () => {
    const curto = metadataRegional({
      titulo: "Sites em Farroupilha",
      descricao: "D",
      path: "/x",
    });
    expect(curto.title).toBe("Sites em Farroupilha");
    const longo = "Sites, tráfego pago e WhatsApp com IA no Rio Grande do Sul";
    const meta = metadataRegional({
      titulo: longo,
      descricao: "D",
      path: "/x",
    });
    expect(meta.title).toEqual({ absolute: longo });
  });
});

describe("conteúdo próprio por região", () => {
  it("nenhum texto se repete entre páginas — nem trocando o nome do local", () => {
    const vistos = new Map<string, string>();
    const repetidos: string[] = [];
    for (const p of paginas) {
      for (const texto of conteudoDe(p)) {
        const neutro = texto.split(p.nomeLocal).join("<LOCAL>");
        const dono = vistos.get(neutro);
        if (dono !== undefined && dono !== p.chave) {
          repetidos.push(`${p.chave} repete ${dono}: "${texto.slice(0, 70)}…"`);
        }
        vistos.set(neutro, p.chave);
      }
    }
    expect(repetidos).toEqual([]);
  });

  it("cada página aplica os quatro serviços, uma vez cada", () => {
    for (const p of paginas) {
      expect(p.aplicacoes.map((a) => a.servico).sort(), p.chave).toEqual([
        "crm",
        "sites",
        "trafego",
        "wordpress",
      ]);
    }
  });

  it("tem FAQ, contexto e introdução", () => {
    for (const p of paginas) {
      expect(p.perguntas.length, p.chave).toBeGreaterThanOrEqual(3);
      expect(p.contexto.paragrafos.length, p.chave).toBeGreaterThanOrEqual(2);
      expect(p.intro.length, p.chave).toBeGreaterThanOrEqual(2);
    }
  });

  it("estados apresentam as cidades disponíveis", () => {
    for (const estado of ESTADOS_ATENDIDOS) {
      expect(estado.cidades.length, estado.uf).toBeGreaterThan(0);
    }
  });
});

describe("outras frentes de marketing digital", () => {
  it("são os serviços reais do catálogo, cada um levando a uma página comercial", () => {
    expect(OUTRAS_FRENTES.map((f) => f.slug).sort()).toEqual([
      "autoridade-local-360",
      "gestao-mensal",
      "hospedagem-vps",
      "manutencao",
      "setup-ads",
      "sistemas-apis",
    ]);
    for (const frente of OUTRAS_FRENTES) {
      expect(["trafego", "sites", "wordpress", "crm"]).toContain(
        frente.servico,
      );
      expect(frente.titulo.length).toBeGreaterThan(0);
    }
  });
});

describe("atendimento no próprio local (Feature-034)", () => {
  /** "a distância", "remoto" e "base em Caxias" afastavam o clique no Google. */
  const FORA_DO_LOCAL = /Caxias do Sul|\ba distância|\bremot[oa]\b/i;

  it("fora da página de Caxias, nada cita a base em Caxias do Sul nem atendimento a distância", () => {
    const textos = [
      {
        nomeLocal: "Onde atendemos",
        texto: [
          ONDE_ATENDEMOS.titulo,
          ONDE_ATENDEMOS.descricao,
          ...ONDE_ATENDEMOS.intro,
          ...ONDE_ATENDEMOS.perguntas.flatMap((f) => [f.pergunta, f.resposta]),
        ],
      },
      ...paginas
        .filter((p) => !("base" in p && p.base))
        .map((p) => ({
          nomeLocal: p.chave,
          texto: [p.titulo, p.descricao, p.resumo, ...conteudoDe(p)],
        })),
    ];
    for (const p of textos) {
      for (const texto of p.texto) {
        expect(texto, p.nomeLocal).not.toMatch(FORA_DO_LOCAL);
      }
    }
  });

  it("título e descrição citam o próprio local", () => {
    for (const p of paginas) {
      expect(p.titulo, p.chave).toContain(p.nomeLocal);
      expect(p.descricao, p.chave).toContain(p.nomeLocal);
    }
  });

  it("a página da base também não fala em atendimento a distância", () => {
    const base = paginas.find((p) => "base" in p && p.base)!;
    for (const texto of [base.titulo, base.descricao, ...conteudoDe(base)]) {
      expect(texto, base.chave).not.toMatch(/a distância|\bremot[oa]\b/i);
    }
  });

  it("nenhuma página alega presença física (escritório, loja, sede, unidade)", () => {
    const todosOsTextos = [
      ...ONDE_ATENDEMOS.intro,
      ...ONDE_ATENDEMOS.perguntas.flatMap((f) => [f.pergunta, f.resposta]),
      ...paginas.flatMap(conteudoDe),
    ];
    for (const texto of todosOsTextos) {
      expect(texto).not.toMatch(
        /\b(nosso|nossa) (escritório|loja|sede|unidade|filial)\b/i,
      );
      expect(texto).not.toMatch(/\bvisite\b|\batendimento presencial\b/i);
    }
  });

  it("só Caxias do Sul é marcada como base", () => {
    const bases = paginas.filter((p) => "base" in p && p.base);
    expect(bases.map((p) => p.nomeLocal)).toEqual(["Caxias do Sul"]);
  });
});

import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import { GET as getLlms } from "@/app/llms.txt/route";
import { GET as getLlmsFull } from "@/app/llms-full.txt/route";
import { EMPRESA, SERVICOS_COM_PAGINA, SITE_URL } from "@backend/lib/site";
import {
  ESTADOS_ATENDIDOS,
  ONDE_ATENDEMOS,
} from "@website/content/atendimento";
import {
  PAGINAS_SERVICO_LOCAL,
  pathServicoLocal,
} from "@website/content/litoral-norte";
import { LLMS_FULL_PATH, montarLlmsFullTxt, montarLlmsTxt } from "./llms";

describe("páginas de serviço no Litoral Norte nos arquivos para IA", () => {
  it("o llms.txt linka cada uma e o llms-full traz o texto delas", () => {
    const resumo = montarLlmsTxt();
    const completo = montarLlmsFullTxt();
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(resumo).toContain(`${SITE_URL}${pathServicoLocal(p)}`);
      expect(completo).toContain(p.h1);
      expect(completo).toContain(p.contexto.paragrafos[0]);
      expect(completo).toContain(p.perguntas[0].resposta);
    }
  });
});

const urlsDoSitemap = new Set(sitemap().map((e) => e.url.replace(/\/$/, "")));

function links(texto: string): string[] {
  return [...texto.matchAll(/\]\((https?:[^)\s]+)\)/g)].map((m) => m[1]);
}

describe("/llms.txt", () => {
  const texto = montarLlmsTxt();

  it("abre com o nome e a descrição da empresa em citação", () => {
    const [titulo, , citacao] = texto.split("\n");
    expect(titulo).toBe(`# ${EMPRESA.nome}`);
    expect(citacao).toBe(`> ${EMPRESA.descricao}`);
  });

  it("todo link é absoluto e aponta para uma página do sitemap", () => {
    const fora = links(texto).filter(
      (url) =>
        url !== `${SITE_URL}${LLMS_FULL_PATH}` &&
        !urlsDoSitemap.has(url.replace(/\/$/, "")),
    );
    expect(fora).toEqual([]);
    expect(links(texto).every((url) => url.startsWith(SITE_URL))).toBe(true);
  });

  it("lista os serviços com a mesma descrição das páginas e linka a versão completa", () => {
    for (const s of SERVICOS_COM_PAGINA) expect(texto).toContain(s.resumo);
    expect(links(texto)).toContain(`${SITE_URL}${LLMS_FULL_PATH}`);
  });

  it("lista toda página regional do sitemap", () => {
    const regionais = [...urlsDoSitemap].filter((u) =>
      u.includes("/atendimento"),
    );
    for (const url of regionais) expect(links(texto), url).toContain(url);
  });
});

describe("/llms-full.txt", () => {
  const texto = montarLlmsFullTxt();

  it("abre como o llms.txt: nome e descrição em citação", () => {
    expect(
      texto.startsWith(`# ${EMPRESA.nome}\n\n> ${EMPRESA.descricao}`),
    ).toBe(true);
  });

  it("traz o texto das páginas, não um resumo reescrito", () => {
    for (const s of SERVICOS_COM_PAGINA) expect(texto).toContain(s.paraQuem);
    expect(texto).toContain(ONDE_ATENDEMOS.perguntas[0].resposta);
    for (const estado of ESTADOS_ATENDIDOS) {
      expect(texto).toContain(estado.h1);
      expect(texto).toContain(estado.contexto.paragrafos[0]);
      for (const cidade of estado.cidades) {
        expect(texto).toContain(cidade.h1);
        expect(texto).toContain(cidade.perguntas[0].resposta);
      }
    }
  });
});

describe("rotas", () => {
  it("respondem 200 em texto puro", async () => {
    for (const get of [getLlms, getLlmsFull]) {
      const resposta = get();
      expect(resposta.status).toBe(200);
      expect(resposta.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(await resposta.text()).toMatch(/^# LeadForge Digital/);
    }
  });
});

/**
 * Rotas "Onde atendemos": só as localidades cadastradas existem — qualquer
 * outra URL de /atendimento é 404 — e todas entram no sitemap.
 */

import { describe, expect, it } from "vitest";
import * as indice from "./page";
import * as estadoPage from "./[uf]/page";
import * as cidadePage from "./[uf]/[cidade]/page";
import sitemap from "../sitemap";
import { absoluteUrl } from "@backend/lib/site";
import {
  ESTADOS_ATENDIDOS,
  pathsRegionais,
} from "@website/content/atendimento";

function params<T>(value: T) {
  return { params: Promise.resolve(value) };
}

/** `notFound()` lança um erro cujo `digest` carrega o 404. */
async function expect404(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({
    digest: expect.stringContaining("404"),
  });
}

describe("geração estática", () => {
  it("estados e cidades fora do cadastro não são servidos (dynamicParams = false)", () => {
    expect(estadoPage.dynamicParams).toBe(false);
    expect(cidadePage.dynamicParams).toBe(false);
  });

  it("gera só os estados cadastrados — as 27 unidades da federação", () => {
    const ufs = estadoPage.generateStaticParams().map((p) => p.uf);
    expect(ufs).toEqual(ESTADOS_ATENDIDOS.map((e) => e.uf));
    expect(ufs).toHaveLength(27);
  });

  it("no build (params vazio, como o Next chama) gera todas as 30 cidades com o estado", () => {
    // O Next só encadeia generateStaticParams de layout: a página de estado
    // não é pai desta rota, e o build chama a função com `params: {}`.
    const todas = cidadePage.generateStaticParams({ params: {} });
    expect(todas).toHaveLength(30);
    expect(todas).toContainEqual({ uf: "pe", cidade: "recife" });
    expect(todas).toContainEqual({ uf: "df", cidade: "brasilia" });
    expect(todas).toContainEqual({ uf: "rs", cidade: "caxias-do-sul" });
  });

  it("com o estado informado, só as cidades dele", () => {
    expect(cidadePage.generateStaticParams({ params: { uf: "rs" } })).toEqual([
      { uf: "rs", cidade: "caxias-do-sul" },
      { uf: "rs", cidade: "porto-alegre" },
      { uf: "rs", cidade: "bento-goncalves" },
      { uf: "rs", cidade: "farroupilha" },
    ]);
    expect(cidadePage.generateStaticParams({ params: { uf: "xx" } })).toEqual(
      [],
    );
  });
});

describe("metadados e canonical", () => {
  it("índice com canonical próprio", () => {
    expect(indice.metadata.alternates?.canonical).toBe("/atendimento");
  });

  it("estado e cidade com título e canonical da própria URL", async () => {
    const mg = await estadoPage.generateMetadata(params({ uf: "mg" }));
    // 44 caracteres: com " | LeadForge Digital" passaria de 60, então sai
    // sem a marca (`tituloDaPagina`). Feature-034: começa pela busca.
    expect(mg.title).toEqual({
      absolute: "Agência de marketing digital em Minas Gerais",
    });
    expect(mg.alternates?.canonical).toBe("/atendimento/mg");

    const bento = await cidadePage.generateMetadata(
      params({ uf: "rs", cidade: "bento-goncalves" }),
    );
    expect(bento.alternates?.canonical).toBe("/atendimento/rs/bento-goncalves");
    expect(JSON.stringify(bento.title)).toContain("Bento Gonçalves");
  });

  it("localidade desconhecida não ganha metadata", async () => {
    expect(await estadoPage.generateMetadata(params({ uf: "xx" }))).toEqual({});
    expect(
      await cidadePage.generateMetadata(
        params({ uf: "sp", cidade: "caxias-do-sul" }),
      ),
    ).toEqual({});
  });
});

describe("404 de localidade inexistente", () => {
  it("estado desconhecido", async () => {
    await expect404(estadoPage.default(params({ uf: "xx" })));
  });

  it("cidade desconhecida ou sob o estado errado", async () => {
    await expect404(
      cidadePage.default(params({ uf: "rs", cidade: "pelotas" })),
    );
    await expect404(
      cidadePage.default(params({ uf: "sp", cidade: "caxias-do-sul" })),
    );
  });
});

describe("sitemap", () => {
  it("lista cada página regional uma vez", () => {
    const urls = sitemap().map((entrada) => entrada.url);
    for (const path of pathsRegionais()) {
      expect(urls.filter((u) => u === absoluteUrl(path))).toHaveLength(1);
    }
    expect(new Set(urls).size).toBe(urls.length);
  });
});

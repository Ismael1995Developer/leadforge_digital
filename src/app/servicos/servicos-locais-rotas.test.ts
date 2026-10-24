/**
 * Rotas de serviço por localidade do Litoral Norte: só as localidades
 * cadastradas existem — qualquer outra cidade sob o hub é 404 — e todas
 * entram no sitemap com a data do próprio conteúdo.
 */

import { describe, expect, it } from "vitest";
import * as trafegoLocal from "./gestor-trafego/[cidade]/page";
import * as sitesLocal from "./desenvolvimento-moderno/[cidade]/page";
import * as crmLocal from "../crm-whatsapp-ia/[cidade]/page";
import sitemap from "../sitemap";
import { absoluteUrl } from "@backend/lib/site";
import {
  PAGINAS_SERVICO_LOCAL,
  paginasDoServico,
  pathServicoLocal,
  type ServicoLocalId,
} from "@website/content/litoral-norte";

function params<T>(value: T) {
  return { params: Promise.resolve(value) };
}

/** `notFound()` lança um erro cujo `digest` carrega o 404. */
async function expect404(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({
    digest: expect.stringContaining("404"),
  });
}

const ROTAS: Record<ServicoLocalId, typeof trafegoLocal> = {
  trafego: trafegoLocal,
  sites: sitesLocal,
  crm: crmLocal,
};

describe.each(Object.entries(ROTAS) as [ServicoLocalId, typeof trafegoLocal][])(
  "rota de %s por localidade",
  (servico, rota) => {
    it("só gera as localidades cadastradas (dynamicParams = false)", () => {
      expect(rota.dynamicParams).toBe(false);
      expect(rota.generateStaticParams()).toEqual(
        paginasDoServico(servico).map((p) => ({ cidade: p.localidade.slug })),
      );
    });

    it("metadata com canonical da própria URL e cartão grande do Twitter", async () => {
      for (const p of paginasDoServico(servico)) {
        const meta = await rota.generateMetadata(
          params({ cidade: p.localidade.slug }),
        );
        expect(meta.description).toBe(p.descricao);
        expect(meta.alternates?.canonical).toBe(pathServicoLocal(p));
        expect(meta.openGraph?.url).toBe(pathServicoLocal(p));
        // O twitter da página substitui o do layout: o cartão grande e a
        // imagem têm de vir daqui, senão cai para "summary" sem imagem.
        expect(meta.twitter).toMatchObject({
          card: "summary_large_image",
          images: ["/og-image.jpg"],
        });
      }
    });

    it("cidade fora do cadastro é 404, inclusive Capão Novo", async () => {
      expect(
        await rota.generateMetadata(params({ cidade: "capao-novo" })),
      ).toEqual({});
      await expect404(rota.default(params({ cidade: "capao-novo" })));
      await expect404(rota.default(params({ cidade: "nao-existe" })));
    });
  },
);

describe("piloto: tráfego pago em Capão da Canoa", () => {
  it("título sem a marca, porque com ela passaria de 60 caracteres", async () => {
    const meta = await trafegoLocal.generateMetadata(
      params({ cidade: "capao-da-canoa" }),
    );
    expect(meta.title).toEqual({
      absolute: "Gestão de Tráfego Pago em Capão da Canoa e Capão Novo",
    });
  });
});

describe("sitemap", () => {
  it("lista cada página de serviço por localidade, com a data do conteúdo", () => {
    const porUrl = new Map(sitemap().map((e) => [e.url, e.lastModified]));
    for (const p of PAGINAS_SERVICO_LOCAL) {
      expect(
        porUrl.get(absoluteUrl(pathServicoLocal(p))),
        pathServicoLocal(p),
      ).toBe(p.atualizadoEm);
    }
  });
});

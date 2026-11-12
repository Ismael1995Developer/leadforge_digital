import type { MetadataRoute } from "next";
import { absoluteUrl } from "@backend/lib/site";
import { PRODUTOS, produtoPath } from "@website/content/produtos";
import { FLOW } from "@website/content/leadforge-flow";
import { LEGISPRO } from "@website/content/legispro";
import {
  ATENDIMENTO_PATH,
  ESTADOS_ATENDIDOS,
  pathCidade,
  pathEstado,
  pathsRegionais,
  type Regiao,
} from "@website/content/atendimento";
import {
  PAGINAS_SERVICO_LOCAL,
  pathServicoLocal,
  pathsServicoLocal,
} from "@website/content/litoral-norte";

/**
 * Sitemap com as rotas indexáveis do site.
 *
 * Só entram páginas públicas que devem aparecer na busca. Rotas de token
 * (proposta, contrato, cobrança, resultado de ferramenta), área logada e
 * páginas de autenticação ficam de fora — todas já declaram noindex ou estão
 * bloqueadas no robots.txt. Listar uma URL noindex no sitemap é sinal
 * contraditório e gera aviso no Search Console.
 *
 * `lastModified` é a data da última mudança de CONTEÚDO de cada página (texto,
 * título, seções) — não a do build. Com a data do build, as 69 URLs saíam com
 * a mesma data a cada deploy, e o Google descarta `lastmod` que não é fiel.
 * Também não dá para tirar do git no build: o CI clona só o último commit.
 *
 * AO MUDAR O CONTEÚDO DE UMA PÁGINA, ATUALIZE A DATA DELA AQUI. Mudança só de
 * cabeçalho/rodapé ou de estilo não conta.
 */
const ATUALIZADO_EM: Record<string, string> = {
  "/": "2026-10-09",
  "/servicos": "2026-10-12",
  "/crm-whatsapp-ia": "2026-11-07",
  [FLOW.path]: FLOW.updatedAt,
  [LEGISPRO.path]: LEGISPRO.updatedAt,
  "/servicos/gestor-trafego": "2026-10-20",
  "/servicos/desenvolvimento-moderno": "2026-10-20",
  "/servicos/wordpress": "2026-10-05",
  "/diagnostico": "2026-08-01",
  "/portfolio": "2026-09-29",
  "/contato": "2026-10-12",
  "/sobre": "2026-10-12",
  "/politicas/privacidade": "2026-10-05",
  "/politicas/termos": "2026-10-05",
  "/politicas/cookies": "2026-10-05",
  [ATENDIMENTO_PATH]: "2026-10-06",
  // Página regional que mudou sozinha, sem o resto da região.
  "/atendimento/rs/caxias-do-sul": "2026-10-12",
};

/** Páginas de estado e cidade: a data do arquivo da região em `content/atendimento`. */
const REGIAO_ATUALIZADA_EM: Record<Regiao, string> = {
  Sul: "2026-10-06",
  Sudeste: "2026-10-06",
  "Centro-Oeste": "2026-10-06",
  Nordeste: "2026-10-06",
  Norte: "2026-10-06",
};

/** Data de uma URL: a própria, senão a da região (páginas regionais). */
function dataDeAtualizacao(path: string): string {
  const produto = PRODUTOS.find((p) => produtoPath(p.slug) === path);
  if (produto) return produto.updatedAt;
  const local = PAGINAS_SERVICO_LOCAL.find((p) => pathServicoLocal(p) === path);
  if (local) return local.atualizadoEm;
  const propria = ATUALIZADO_EM[path];
  if (propria) return propria;
  const estado = ESTADOS_ATENDIDOS.find(
    (e) =>
      pathEstado(e) === path ||
      e.cidades.some((cidade) => pathCidade(e, cidade) === path),
  );
  if (estado) return REGIAO_ATUALIZADA_EM[estado.regiao];
  throw new Error(`Sitemap: rota sem data de atualização: ${path}`);
}

export default function sitemap(): MetadataRoute.Sitemap {
  const rotas: ReadonlyArray<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "weekly", priority: 1.0 },
    { path: "/servicos", changeFrequency: "monthly", priority: 0.9 },
    { path: "/crm-whatsapp-ia", changeFrequency: "weekly", priority: 0.95 },
    { path: FLOW.path, changeFrequency: "monthly", priority: 0.9 },
    { path: LEGISPRO.path, changeFrequency: "monthly", priority: 0.8 },
    {
      path: "/servicos/gestor-trafego",
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      path: "/servicos/desenvolvimento-moderno",
      changeFrequency: "monthly",
      priority: 0.9,
    },
    { path: "/servicos/wordpress", changeFrequency: "monthly", priority: 0.8 },
    { path: "/diagnostico", changeFrequency: "weekly", priority: 0.9 },
    { path: "/portfolio", changeFrequency: "monthly", priority: 0.7 },
    { path: "/sobre", changeFrequency: "yearly", priority: 0.6 },
    { path: "/contato", changeFrequency: "yearly", priority: 0.7 },
    {
      path: "/politicas/privacidade",
      changeFrequency: "yearly",
      priority: 0.3,
    },
    { path: "/politicas/termos", changeFrequency: "yearly", priority: 0.3 },
    { path: "/politicas/cookies", changeFrequency: "yearly", priority: 0.3 },
    // Páginas de produto (5A.11): a lista vem de `content/produtos`.
    ...PRODUTOS.map((p) => ({
      path: produtoPath(p.slug),
      changeFrequency: "weekly" as const,
      priority: 0.85,
    })),
    // "Onde atendemos": as MESMAS URLs que as rotas geram (fonte única em
    // WebSite/src/content/atendimento.ts) — localidade nova entra aqui sozinha.
    ...pathsRegionais().map((path) => ({
      path,
      changeFrequency: "monthly" as const,
      priority: path === ATENDIMENTO_PATH ? 0.7 : 0.6,
    })),
    // Serviço × localidade do Litoral Norte: as MESMAS URLs que as rotas
    // geram (fonte única em WebSite/src/content/litoral-norte).
    ...pathsServicoLocal().map((path) => ({
      path,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];

  return rotas.map((rota) => ({
    url: absoluteUrl(rota.path),
    lastModified: dataDeAtualizacao(rota.path),
    changeFrequency: rota.changeFrequency,
    priority: rota.priority,
  }));
}

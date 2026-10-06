import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";
import { ATENDIMENTO_PATH, pathsRegionais } from "@/content/atendimento";

/**
 * Sitemap com as rotas indexáveis do site.
 *
 * Só entram páginas públicas que devem aparecer na busca. Rotas de token
 * (proposta, contrato, cobrança, resultado de ferramenta), área logada e
 * páginas de autenticação ficam de fora — todas já declaram noindex ou estão
 * bloqueadas no robots.txt. Listar uma URL noindex no sitemap é sinal
 * contraditório e gera aviso no Search Console.
 *
 * `lastModified` usa a data do build: o site é reconstruído quando o conteúdo
 * muda, então essa é a informação de atualização mais fiel disponível hoje.
 * Se um dia houver blog com data por artigo, a data deve vir do conteúdo.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const buildDate = new Date();

  const rotas: ReadonlyArray<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "weekly", priority: 1.0 },
    { path: "/servicos", changeFrequency: "monthly", priority: 0.9 },
    { path: "/crm-whatsapp-ia", changeFrequency: "weekly", priority: 0.95 },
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
    {
      path: "/politicas/privacidade",
      changeFrequency: "yearly",
      priority: 0.3,
    },
    { path: "/politicas/termos", changeFrequency: "yearly", priority: 0.3 },
    { path: "/politicas/cookies", changeFrequency: "yearly", priority: 0.3 },
    // "Onde atendemos": as MESMAS URLs que as rotas geram (fonte única em
    // src/content/atendimento.ts) — localidade nova entra aqui sozinha.
    ...pathsRegionais().map((path) => ({
      path,
      changeFrequency: "monthly" as const,
      priority: path === ATENDIMENTO_PATH ? 0.7 : 0.6,
    })),
  ];

  return rotas.map((rota) => ({
    url: absoluteUrl(rota.path),
    lastModified: buildDate,
    changeFrequency: rota.changeFrequency,
    priority: rota.priority,
  }));
}

/**
 * LeadForge Precifica — categorias de serviço como constante fixa (mesmo
 * padrão de areas-tecnicas.ts / complexidade.ts). `example` é só referência
 * exibida como dica no formulário, não é validado.
 */

export interface ServiceCategoryDef {
  id: string;
  name: string;
  example: string;
}

export const SERVICE_CATEGORIES: ServiceCategoryDef[] = [
  {
    id: "mkt",
    name: "Marketing e Estratégia Digital",
    example:
      "Planejamento digital, diagnóstico, consultoria, campanhas, calendário de marketing e posicionamento de marca",
  },
  {
    id: "soc",
    name: "Redes Sociais e Conteúdo",
    example:
      "Gestão de Facebook e Instagram, criação de posts, legendas, criativos, vídeos simples e planejamento editorial",
  },
  {
    id: "ads",
    name: "Tráfego Pago e Performance",
    example:
      "Google Ads, Meta Ads, configuração de campanhas, remarketing, acompanhamento e otimização",
  },
  {
    id: "web",
    name: "Sites e Presença Digital",
    example:
      "Sites institucionais, landing pages, páginas de vendas, blogs, lojas virtuais, domínio e hospedagem",
  },
  {
    id: "aut",
    name: "Automação, CRM e Inteligência Artificial",
    example:
      "Automação com n8n, WhatsApp, ManyChat, CRM, agentes de IA, atendimento automático e follow-up",
  },
  {
    id: "seo",
    name: "Google e Visibilidade Local",
    example:
      "Google Meu Negócio, SEO local, otimização de perfil, avaliações, mapas e presença em pesquisas",
  },
  {
    id: "dev",
    name: "Sistemas e Integrações",
    example:
      "Desenvolvimento de sistemas, APIs, integrações entre plataformas, dashboards e ferramentas internas",
  },
  {
    id: "sup",
    name: "Suporte, Manutenção e Segurança",
    example:
      "Manutenção de sites, atualizações, backups, correções, segurança, monitoramento e suporte técnico",
  },
];

export function getServiceCategory(id: string): ServiceCategoryDef | undefined {
  return SERVICE_CATEGORIES.find((c) => c.id === id);
}

/**
 * Vínculo categoria → áreas técnicas permitidas (§3/§5). Constante no código
 * (decisão travada) em vez de tabela `category_technical_areas` no banco —
 * muda raramente e não precisa de tela de configuração. `defaultAreaId` é
 * pré-selecionado ao escolher a categoria; `allowedAreaIds` filtra o select
 * de área técnica (sempre inclui o próprio default).
 */
export interface CategoryAreaLink {
  defaultAreaId: string;
  allowedAreaIds: string[];
}

export const CATEGORY_TECHNICAL_AREAS: Record<string, CategoryAreaLink> = {
  // Marketing e Estratégia Digital: planejamento, diagnóstico, campanhas.
  mkt: {
    defaultAreaId: "estrategia",
    allowedAreaIds: ["estrategia", "conteudo", "trafego", "design"],
  },
  // Redes Sociais e Conteúdo.
  soc: {
    defaultAreaId: "conteudo",
    allowedAreaIds: ["conteudo", "design", "estrategia"],
  },
  // Tráfego Pago e Performance.
  ads: {
    defaultAreaId: "trafego",
    allowedAreaIds: ["trafego", "design", "estrategia", "automacao"],
  },
  // Sites e Presença Digital.
  web: {
    defaultAreaId: "web",
    allowedAreaIds: ["web", "design", "dev", "infra"],
  },
  // Automação, CRM e Inteligência Artificial.
  aut: {
    defaultAreaId: "automacao",
    allowedAreaIds: ["automacao", "dev", "estrategia"],
  },
  // Google e Visibilidade Local (Google Meu Negócio, SEO local, mapas).
  seo: {
    defaultAreaId: "trafego",
    allowedAreaIds: ["trafego", "web", "estrategia", "automacao"],
  },
  // Sistemas e Integrações.
  dev: {
    defaultAreaId: "dev",
    allowedAreaIds: ["dev", "automacao", "infra", "seguranca"],
  },
  // Suporte, Manutenção e Segurança.
  sup: {
    defaultAreaId: "suporte",
    allowedAreaIds: ["suporte", "infra", "seguranca", "dev", "automacao"],
  },
};

export function getCategoryAreaLink(
  categoryId: string,
): CategoryAreaLink | undefined {
  return CATEGORY_TECHNICAL_AREAS[categoryId];
}

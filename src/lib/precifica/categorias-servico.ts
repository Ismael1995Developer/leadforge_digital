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

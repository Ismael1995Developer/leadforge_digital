/**
 * Ordem da Gestão SaaS. Gestão de Módulos fica imediatamente depois de Suporte.
 * A aba só entra quando a tela existe.
 */
export const SAAS_NAV = [
  { href: "/dashboard/saas/visao-geral", label: "Visão geral" },
  { href: "/dashboard/saas/organizacoes", label: "Organizações" },
  { href: "/dashboard/saas/planos", label: "Planos" },
  { href: "/dashboard/saas/financeiro", label: "Financeiro" },
  { href: "/dashboard/saas/comunicacao", label: "Comunicação" },
  { href: "/dashboard/saas/crescimento", label: "Crescimento" },
  { href: "/dashboard/saas/experiencia", label: "Experiência do Cliente" },
  { href: "/dashboard/saas/ia", label: "IA" },
  { href: "/dashboard/saas/monitoramento", label: "Monitoramento LegisPro" },
  { href: "/dashboard/saas/suporte", label: "Suporte" },
  { href: "/dashboard/saas/modulos", label: "Gestão de Módulos" },
] as const;

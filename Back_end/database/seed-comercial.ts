/**
 * Importa o catálogo comercial do ClickUp (planilha leadforge_clickup_migracao)
 * para o espaço "marketing": serviços e combos. Idempotente (checa por nome).
 * Também cria os recursos externos Bolten (custo de Repasse, inativos) que
 * ainda não existirem — ver Back_end/src/lib/external-addons/bolten-catalog.ts.
 * Rodar: npx tsx Back_end/database/seed-comercial.ts   (em prod, roda sozinho? não — é
 * dado de catálogo; rodar uma vez manualmente ou via npm run db:seed-comercial)
 */
import { PrismaClient, ServiceType, ComboStatus } from "@prisma/client";
import { ensureBoltenExternalAddons } from "@backend/lib/external-addons/bolten-catalog";

const prisma = new PrismaClient();
const SPACE = "marketing";

type ServiceSeed = {
  name: string;
  type: ServiceType;
  recurring?: boolean;
  description: string;
};

const SERVICES: ServiceSeed[] = [
  {
    name: "Gestão mensal de marketing digital",
    type: "RECURRING",
    recurring: true,
    description: "Base dos combos comerciais e receita recorrente.",
  },
  {
    name: "Planejamento mensal de marketing",
    type: "RECURRING",
    recurring: true,
    description: "Estratégia mensal e calendário de conteúdo.",
  },
  {
    name: "Gestão completa de redes sociais",
    type: "RECURRING",
    recurring: true,
    description: "Posts, stories, carrosséis, legendas e programação.",
  },
  {
    name: "Tráfego pago Meta Ads",
    type: "RECURRING",
    recurring: true,
    description:
      "Campanhas WhatsApp, reconhecimento, engajamento, leads, testes e relatórios.",
  },
  {
    name: "Google Ads",
    type: "RECURRING",
    recurring: true,
    description: "Pesquisa/local, conversões e serviços de intenção forte.",
  },
  {
    name: "Automação, CRM e atendimento",
    type: "SETUP",
    description:
      "WhatsApp, Instagram, CRM simples, pipeline, follow-up e integrações.",
  },
  {
    name: "Sites e landing pages",
    type: "ONE_OFF",
    description:
      "Site institucional, landing page, páginas de captura/obrigado e integrações.",
  },
  {
    name: "Manutenção mensal de site",
    type: "MAINTENANCE",
    recurring: true,
    description: "SSL, backups, proteção, atualizações e suporte.",
  },
  {
    name: "Google Meu Negócio e SEO local",
    type: "SETUP",
    description: "Perfil, fotos, descrições, avaliações, posts e SEO local.",
  },
  {
    name: "Identidade digital e posicionamento",
    type: "CONSULTING",
    description:
      "Bio, perfil, linha editorial, destaques, paleta e comunicação.",
  },
  {
    name: "Conteúdo e criativos",
    type: "RECURRING",
    recurring: true,
    description:
      "Posts, stories, carrosséis, criativos para anúncios e datas comemorativas.",
  },
  {
    name: "Consultoria, diagnóstico e treinamento",
    type: "CONSULTING",
    description:
      "Diagnóstico digital, auditorias, treinamento CRM/WhatsApp/ferramentas.",
  },
  {
    name: "Relatórios e dashboards",
    type: "RECURRING",
    recurring: true,
    description:
      "Relatórios mensais, indicadores, Looker/Power BI quando avançado.",
  },
  {
    name: "Projetos especiais e tecnologia",
    type: "ONE_OFF",
    description: "Integrações, N8N, webhooks, formulários inteligentes e APIs.",
  },
];

type ComboSeed = {
  name: string;
  audience?: string;
  level?: string;
  minPrice?: number;
  idealPrice?: number;
  premiumPrice?: number;
  setupPrice?: number;
  priceNote?: string;
  description?: string;
  status?: ComboStatus;
  clickupId?: string;
};

const COMBOS: ComboSeed[] = [
  {
    name: "Presença Digital",
    audience: "Pequenos negócios com baixa presença digital",
    level: "Entrada",
    minPrice: 700,
    premiumPrice: 1200,
    priceNote: "R$ 700–1.200/mês",
    description:
      "Social media + tráfego básico + relatório + reunião mensal. Setup R$ 300–800; mídia paga separada.",
  },
  {
    name: "Crescimento Digital",
    audience:
      "Negócios que já têm presença e querem melhorar estratégia, tráfego, atendimento e CRM",
    level: "Intermediário",
    minPrice: 1200,
    premiumPrice: 1800,
    priceNote: "R$ 1.200–1.800/mês",
    description:
      "Social media + tráfego + CRM básico + automação inicial + relatório. Mídia paga separada.",
  },
  {
    name: "Operação Digital",
    audience:
      "Negócios com volume de atendimento e necessidade de CRM/automação/processos",
    level: "Completo",
    minPrice: 1800,
    premiumPrice: 2500,
    priceNote: "R$ 1.800–2.500/mês",
    description:
      "Marketing + CRM + automações + relatórios + reuniões estratégicas + melhoria contínua. Pode incluir automações avançadas e GMN.",
  },
  {
    name: "LeadForge Start — Presença Digital",
    audience:
      "Salões, barbearias, pet shops, restaurantes, lojas locais e prestadores",
    level: "Entrada",
    minPrice: 800,
    idealPrice: 1000,
    premiumPrice: 1400,
    setupPrice: 400,
    priceNote: "Mínimo R$ 800 · Ideal R$ 1.000 · Premium R$ 1.400/mês",
    description:
      "Mínimo: 6 posts, 6 stories, 1 campanha Meta, 2 criativos, relatório simples e reunião 30min. Premium: 10 posts, 10 stories, 2 carrosséis, 2 campanhas, testes e GMN. Verba Meta recomendada R$ 600/mês.",
    clickupId: "86e1mt3x0",
  },
  {
    name: "LeadForge Bolten Start",
    level: "Entrada/Revenda",
    audience: "Revenda/estrutura Bolten",
    status: "ANALYSIS",
    description: "Combo de revenda Bolten (detalhar).",
    clickupId: "86e1t3nq4",
  },
  {
    name: "LeadForge Bolten Growth",
    level: "Intermediário/Revenda",
    audience: "Revenda/estrutura Bolten",
    status: "ANALYSIS",
    description: "Combo de revenda Bolten (detalhar).",
    clickupId: "86e1t3nvk",
  },
  {
    name: "LeadForge Bolten Scale",
    level: "Completo/Revenda",
    audience: "Revenda/estrutura Bolten",
    status: "ANALYSIS",
    description: "Combo de revenda Bolten (detalhar).",
    clickupId: "86e1t3p10",
  },
  {
    name: "Combo LeadForge AdFlow",
    level: "Tráfego",
    audience: "Clientes com foco em anúncios",
    description: "Pacote focado em tráfego pago.",
    clickupId: "86e1mnfm0",
  },
  {
    name: "Combo LeadForge BeautyRise",
    level: "Beleza",
    audience: "Beleza, estética, salões, manicures e cabeleireiras",
    description: "Pacote de nicho beleza.",
    clickupId: "86e1mngem",
  },
  {
    name: "Combo LeadForge DealTrack",
    level: "Comercial",
    audience: "Clientes que precisam acompanhar oportunidades",
    description: "Pacote com foco em CRM/oportunidades.",
    clickupId: "86e1mng59",
  },
  {
    name: "Configuração de IA – Start",
    level: "IA",
    audience: "Advocacia/pequenos escritórios",
    description: "Configuração inicial de IA.",
    clickupId: "86e1vx1bv",
  },
  {
    name: "Configuração de IA – Essencial · Advogados",
    level: "IA Advocacia",
    audience: "Advogados",
    description: "Configuração de IA para advocacia.",
    clickupId: "86e1vx1k3",
  },
  {
    name: "Configuração de IA – Top · Advogados",
    level: "IA Advocacia",
    audience: "Advogados",
    description: "Configuração avançada de IA para advocacia.",
    clickupId: "86e1vx1mr",
  },
  {
    name: "Automação Complementar · Sob Medida",
    level: "Automação",
    audience: "Clientes com processo específico",
    description: "Automação personalizada conforme a necessidade.",
    clickupId: "86e1vx1py",
  },
  {
    name: "Ecossistema Bolten · CRM + IA + WhatsApp",
    level: "CRM + IA + WhatsApp",
    audience: "Operações com atendimento/CRM",
    description: "Ecossistema integrando CRM, IA e WhatsApp.",
    clickupId: "86e1vx1nu",
  },
];

async function main() {
  console.log("🚀 Importando catálogo comercial (espaço marketing)\n");

  let createdS = 0;
  for (const s of SERVICES) {
    const exists = await prisma.service.findFirst({
      where: { name: s.name, space: SPACE, deletedAt: null },
    });
    if (exists) {
      console.log(`  ↩  serviço já existe: ${s.name}`);
      continue;
    }
    await prisma.service.create({
      data: {
        space: SPACE,
        name: s.name,
        type: s.type,
        recurrence: s.recurring ? "MONTHLY" : null,
        description: s.description,
        active: true,
      },
    });
    createdS++;
    console.log(`  ✅ serviço: ${s.name}`);
  }

  let createdC = 0;
  for (const c of COMBOS) {
    const exists = await prisma.combo.findFirst({
      where: { name: c.name, space: SPACE, deletedAt: null },
    });
    if (exists) {
      console.log(`  ↩  combo já existe: ${c.name}`);
      continue;
    }
    await prisma.combo.create({
      data: {
        space: SPACE,
        name: c.name,
        audience: c.audience ?? null,
        level: c.level ?? null,
        minPrice: c.minPrice ?? null,
        idealPrice: c.idealPrice ?? null,
        premiumPrice: c.premiumPrice ?? null,
        setupPrice: c.setupPrice ?? null,
        priceNote: c.priceNote ?? null,
        description: c.description ?? null,
        status: c.status ?? "ACTIVE",
        sourceUrl: c.clickupId
          ? `https://app.clickup.com/t/${c.clickupId}`
          : null,
      },
    });
    createdC++;
    console.log(`  ✅ combo: ${c.name}`);
  }

  // Só o catálogo: a composição dos combos Bolten (quais ferramentas e
  // quantas) ainda não foi decidida e não é preenchida aqui.
  const bolten = await ensureBoltenExternalAddons(prisma, {
    tenantId: "leadforge",
    space: SPACE,
  });
  for (const key of bolten.created) console.log(`  ✅ recurso Bolten: ${key}`);
  for (const key of bolten.existing) {
    console.log(`  ↩  recurso Bolten já existe: ${key}`);
  }
  for (const key of bolten.slugConflicts) {
    console.log(`  ⚠  recurso Bolten não criado (slug em uso): ${key}`);
  }

  const [ts, tc] = await Promise.all([
    prisma.service.count({ where: { space: SPACE, deletedAt: null } }),
    prisma.combo.count({ where: { space: SPACE, deletedAt: null } }),
  ]);
  console.log(
    `\n✨ Concluído — +${createdS} serviços / +${createdC} combos nesta execução. Total no espaço: ${ts} serviços · ${tc} combos.\n`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

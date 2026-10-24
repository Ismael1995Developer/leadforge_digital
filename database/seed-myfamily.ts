/**
 * Importa as tarefas do ClickUp (espaço Myfamily Brasil > pasta TI/Sistemas)
 * para o espaço "myfamily" do LeadForge OS: Projetos, Chamados e Reuniões.
 * Idempotente (checa por título + space). Rodar: npm run db:seed-myfamily
 *
 * Status do ClickUp → colunas do Kanban myfamily (TODO/IN_PROGRESS/DONE):
 *   planning → TODO · in development → IN_PROGRESS · completed → DONE
 *   Chamados sem status entram em TODO (triar). Reuniões → TODO.
 */
import { PrismaClient, TaskStatus } from "@prisma/client";

const prisma = new PrismaClient();
const SPACE = "myfamily";
const url = (id: string) => `https://app.clickup.com/t/${id}`;

type Item = {
  title: string;
  status: TaskStatus;
  category: "Projeto" | "Chamado" | "Reunião";
  id: string;
};

const PROJETOS: Item[] = (
  [
    [
      "🗂️ Projeto — Reestruturação e Limpeza do CRM MyFamily",
      "IN_PROGRESS",
      "86e1k2q9d",
    ],
    ["Ajuste no ERP gurarulhos", "DONE", "86e1y01r6"],
    [
      "✅ Fase 7 — Validação, Testes e Aprovação Final",
      "IN_PROGRESS",
      "86e1k2qy1",
    ],
    [
      "⚙️ Fase 5 — Automação da Classificação de Leads no Funil",
      "IN_PROGRESS",
      "86e1k2que",
    ],
    [
      "🔄 Fase 6 — Regras de Movimentação Automática por Inatividade",
      "IN_PROGRESS",
      "86e1k2qw8",
    ],
    ["Manychat", "IN_PROGRESS", "86e0y57kj"],
    ["Plataforma IFood", "DONE", "86e0y187m"],
    ["Base de dados e geolocalização Mymaps", "DONE", "86e0y18fa"],
    ["Bling", "IN_PROGRESS", "86e0y57wz"],
    [
      "🔍 Projeto — Análise de Sistema: Verificação de Backup CRM & Validação de CNPJ",
      "TODO",
      "86e1k2y63",
    ],
    [
      '📋 Fase 2 — Padronização da Coluna "Situação"',
      "IN_PROGRESS",
      "86e1k2qec",
    ],
    ["Melhorias nos fluxos do ManyChat", "DONE", "86e1gmadd"],
    ["Sistema de Pagamento Mercado Pago", "IN_PROGRESS", "86e1t7u37"],
    [
      "Projeto de Implantação Marketplace com Shopify ou Bling",
      "TODO",
      "86e1wbp8e",
    ],
    [
      '🗺️ Fase 4 — Criação da Coluna "Caminho Sugerido"',
      "IN_PROGRESS",
      "86e1k2qr4",
    ],
    ["Fase 2 – Ajuste para geolocalização", "DONE", "86e0y65v7"],
    [
      '💬 Fase 3 — Padronização da Coluna "Objeção"',
      "IN_PROGRESS",
      "86e1k2qkw",
    ],
    ["Fase 1 – Estrutura e planejamento do catálogo", "DONE", "86e0y60bj"],
    ["Fase 4 – Validação e checklist final", "DONE", "86e0y60ft"],
    ["Fase 3 – Importação no My Maps", "DONE", "86e0y65xt"],
    ["Fase 4 – Organização do mapa", "DONE", "86e0y65za"],
    ["Fase 1 – Preparação da base de dados", "DONE", "86e0y65u0"],
  ] as const
).map(([title, status, id]) => ({
  title,
  status: status as TaskStatus,
  category: "Projeto" as const,
  id,
}));

const CHAMADOS: Item[] = (
  [
    ["Ajuste Coleções B2B", "TODO", "86e1zha0e"],
    ["Ajuste stock Web Sites B2B e B2C", "TODO", "86e1zcqb1"],
    ["Cadastro de Leads no sistema", "TODO", "86e14tk27"],
    ["Ajuste Mymaps para Relátorio do sistema Dashboard", "TODO", "86e1kvfv3"],
    ["Ajuste falhas no sistema de manutenção", "TODO", "86e1vajfc"],
    [
      "Ajuste no sistema Bling - Código de barras peitorais Hermitage",
      "TODO",
      "86e1kqq23",
    ],
    ["Ajsute plataforma Ifood", "TODO", "86e1nhdht"],
    ["ajuste cadastro de intens no bling recife", "TODO", "86e1k364a"],
    ["Ajuste no sistema de impressão loja Rio de janeiro", "TODO", "86e1qv35b"],
    [
      "Responder e-mail — Retorno de Comodato (Cobasi / Techla02)",
      "TODO",
      "86e1kjhq2",
    ],
    [
      "Responder e-mail — Gisele Sabedotti (Atualização do Site / Calendar May/June 2026)",
      "TODO",
      "86e1kjhku",
    ],
    ["Check-in de Recebimento Fortaleza", "TODO", "86e0ybgp0"],
    ["Organização das tarefas", "TODO", "86e1gw2ku"],
    ["Criar campanha de promoção ifood 30%", "TODO", "86e18eaeb"],
    ["Ajudar Tatiane na Manutenção", "TODO", "86e1p6wnb"],
    [
      "Fazer e-mail e organização do Sistema de marketing do B2B e B2C",
      "TODO",
      "86e1m23rr",
    ],
    ["Suporte Equipe Fortaleza Ifood", "TODO", "86e1mu4by"],
    [
      "Analise de Leads qualidade e Perdidos CRM e campanhas",
      "TODO",
      "86e1hx316",
    ],
    ["Verificar Produto sem estoque Guarulhos", "TODO", "86e1xfwt6"],
    [
      "Ajuste falhas nos agentes B2B e falhas no logins customer",
      "TODO",
      "86e1vbq2h",
    ],
    ["Ajustado Stock B2B e B2C", "DONE", "86e1r2qay"],
  ] as const
).map(([title, status, id]) => ({
  title,
  status: status as TaskStatus,
  category: "Chamado" as const,
  id,
}));

const REUNIOES: Item[] = (
  [
    [
      "Ação Campanhas — análise 15/06 e planejamento para rodar em 01/08",
      "86e1uz0hz",
    ],
    [
      "Ação ManyChat — ajustar fluxos e integração com campanhas/CRM",
      "86e1uyypz",
    ],
    ["Ação Mercado Pago — verificar integração e operação", "86e1uyj6k"],
    ["Ação CRM — classificação de leads e ajustes cadastrais", "86e1uy7j6"],
    [
      "Reunião CRM — Ajustes, Mercado Pago, ManyChat e Campanhas | 11/06/2026",
      "86e1uxf8q",
    ],
  ] as const
).map(([title, id]) => ({
  title,
  status: "TODO" as TaskStatus,
  category: "Reunião" as const,
  id,
}));

const ALL = [...PROJETOS, ...CHAMADOS, ...REUNIOES];

async function main() {
  console.log("🚀 Importando tarefas do MyFamily (espaço myfamily)\n");

  const existingTitles = new Set(
    (
      await prisma.task.findMany({
        where: { space: SPACE, deletedAt: null },
        select: { title: true },
      })
    ).map((t) => t.title),
  );

  const positionMap: Record<string, number> = {};
  let created = 0;

  for (const item of ALL) {
    if (existingTitles.has(item.title)) {
      console.log(`  ↩  já existe: ${item.title.slice(0, 60)}`);
      continue;
    }
    if (positionMap[item.status] === undefined) {
      const last = await prisma.task.findFirst({
        where: { space: SPACE, status: item.status, deletedAt: null },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      positionMap[item.status] = (last?.position ?? -1) + 1;
    } else {
      positionMap[item.status]++;
    }

    await prisma.task.create({
      data: {
        space: SPACE,
        title: item.title,
        description: `Tipo: ${item.category}\nFonte ClickUp: ${url(item.id)}`,
        status: item.status,
        position: positionMap[item.status],
      },
    });
    created++;
    console.log(`  ✅ [${item.category}] ${item.title.slice(0, 55)}`);
  }

  const total = await prisma.task.count({
    where: { space: SPACE, deletedAt: null },
  });
  console.log(
    `\n✨ +${created} nesta execução. Total de tarefas no myfamily: ${total}.\n`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

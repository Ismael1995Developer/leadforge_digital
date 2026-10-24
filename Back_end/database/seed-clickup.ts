/**
 * Migração ClickUp → LeadForge OS
 * Roda uma vez: npx tsx Back_end/database/seed-clickup.ts
 * Idempotente — verifica existência antes de criar.
 */
import {
  PrismaClient,
  ClientStatus,
  TaskStatus,
  Priority,
} from "@prisma/client";

const prisma = new PrismaClient();

// ---------------------------------------------------------------------------
// Dados extraídos da planilha leadforge_clickup_migracao.xlsx (2026-06-22)
// ---------------------------------------------------------------------------

type ClientSeed = {
  companyName: string;
  contactName?: string;
  segment: string;
  status: ClientStatus;
  whatsapp?: string;
  email?: string;
  instagram?: string;
  website?: string;
  notes?: string;
  tasks: TaskSeed[];
};

type TaskSeed = {
  title: string;
  description?: string;
  status: TaskStatus;
  priority: Priority;
  dueDate?: string; // YYYY-MM-DD
  nextAction?: string;
};

const DATA: ClientSeed[] = [
  // -----------------------------------------------------------------------
  // 1. Karine Paulino Advocacia
  // -----------------------------------------------------------------------
  {
    companyName: "Karine Paulino Advocacia",
    contactName: "Karine Paulino",
    segment: "advocacia",
    status: "ACTIVE",
    whatsapp: "54991281587",
    email: "karinepaulo.adv@gmail.com",
    instagram: "@karinepaulo.adv",
    website: "https://karineadvocacia.com.br",
    notes:
      "Cliente ativa. Foco: Direito de Família. Conteúdo jurídico mensal + docs estratégicos na base de conhecimento.",
    tasks: [
      // — Planejamento Mensal (conteúdo junho 2026) —
      {
        title: "Story 01/06 — Morar junto já é união estável?",
        description:
          "Conteúdo jurídico para Stories. Fonte: ClickUp https://app.clickup.com/t/86e1mve3p",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-01",
        nextAction: "Criar arte e legenda",
      },
      {
        title:
          "Story 02/06 — 3 sinais de que uma relação pode gerar efeitos jurídicos",
        description:
          "Conteúdo jurídico para Stories. Fonte: ClickUp https://app.clickup.com/t/86e1mvjcy",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-02",
        nextAction: "Criar arte e legenda",
      },
      {
        title: "Story 03/06 — Namoro ou união estável: qual a diferença?",
        description:
          "Conteúdo jurídico para Stories. Fonte: ClickUp https://app.clickup.com/t/86e1mve41",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-03",
        nextAction: "Criar arte e legenda",
      },
      {
        title:
          "Post 10/06 — Antes do Dia dos Namorados: relacionamento também exige clareza",
        description:
          "Post feed temático Dia dos Namorados. Fonte: ClickUp https://app.clickup.com/t/86e1mvfxr",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-10",
        nextAction: "Criar arte e legenda",
      },
      {
        title:
          "Post 15/06 — Violência contra a pessoa idosa: família também é proteção",
        description:
          "Post feed temático. Fonte: ClickUp https://app.clickup.com/t/86e1mvg4b",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-15",
        nextAction: "Criar arte e legenda",
      },
      // — Documentos estratégicos (Base de Conhecimento) —
      {
        title: "Doc: Segmentação de Público — Direito de Família",
        description:
          "Documento estratégico na base de conhecimento do ClickUp. Fonte: https://app.clickup.com/90171142330/docs/2kz9ww5u-8357",
        status: "BACKLOG",
        priority: "MEDIUM",
        nextAction: "Revisar e migrar para base de conhecimento interna",
      },
      {
        title: "Doc: Estratégia Onboarding — Karine Paulino Advocacia",
        description:
          "Documento estratégico na base de conhecimento do ClickUp. Fonte: https://app.clickup.com/90171142330/docs/2kz9ww5u-8197",
        status: "BACKLOG",
        priority: "HIGH",
        nextAction: "Revisar e migrar para base de conhecimento interna",
      },
      {
        title: "Doc: Análise de Mercado e Perfil do Cliente",
        description:
          "Documento estratégico na base de conhecimento do ClickUp. Fonte: https://app.clickup.com/90171142330/docs/2kz9ww5u-8217",
        status: "BACKLOG",
        priority: "MEDIUM",
        nextAction: "Revisar e migrar para base de conhecimento interna",
      },
      {
        title: "Doc: Estratégia, Orientação e Sugestões",
        description:
          "Documento estratégico na base de conhecimento do ClickUp. Fonte: https://app.clickup.com/90171142330/docs/2kz9ww5u-8237",
        status: "BACKLOG",
        priority: "MEDIUM",
        nextAction: "Revisar e migrar para base de conhecimento interna",
      },
      {
        title: "Doc: Calendário Editorial Sazonal",
        description:
          "Calendário editorial sazonal na base de conhecimento do ClickUp. Fonte: https://app.clickup.com/90171142330/docs/2kz9ww5u-8257",
        status: "BACKLOG",
        priority: "MEDIUM",
        nextAction: "Atualizar e migrar para base de conhecimento interna",
      },
    ],
  },

  // -----------------------------------------------------------------------
  // 2. Cris Mary Kay
  // -----------------------------------------------------------------------
  {
    companyName: "Cris Mary Kay",
    contactName: "Cristiele",
    segment: "beleza",
    status: "ACTIVE",
    notes: "Cliente ativa. Foco: campanhas sazonais e conteúdo Mary Kay.",
    tasks: [
      {
        title: "CAMPANHA 1 — Meta Ads — Presentes Mary Kay — Dia dos Namorados",
        description:
          "Campanha sazonal Meta Ads. Fonte: ClickUp https://app.clickup.com/t/86e1jptyk",
        status: "BACKLOG",
        priority: "HIGH",
        nextAction: "Definir verba e criativos",
      },
      {
        title: 'STORY — Enquete "Já escolheu o presente?" — Dia dos Namorados',
        description:
          "Story de enquete aprovado. Fonte: ClickUp https://app.clickup.com/t/86e1jptav",
        status: "REVIEW",
        priority: "MEDIUM",
        nextAction: "Agendar publicação",
      },
      {
        title: "POST — Carrossel — Presentes Mary Kay para o Dia dos Namorados",
        description:
          "Post carrossel agendado. Fonte: ClickUp https://app.clickup.com/t/86e1jptaf",
        status: "IN_PROGRESS",
        priority: "MEDIUM",
        nextAction: "Confirmar data de publicação",
      },
    ],
  },

  // -----------------------------------------------------------------------
  // 3. LeadForge Digital (conteúdo próprio da agência)
  // -----------------------------------------------------------------------
  {
    companyName: "LeadForge Digital (interno)",
    contactName: "Ismael Correia",
    segment: "marketing",
    status: "ACTIVE",
    website: "https://leadforgedigital.com.br",
    instagram: "@leadforgedigital",
    notes:
      "Conteúdo próprio da agência. Tarefas de planejamento mensal e posicionamento.",
    tasks: [
      {
        title:
          "[Post Feed] 01/06 — 5 sinais de que sua empresa precisa organizar o digital",
        description:
          "Post feed próprio. Status original: reagendado. Fonte: ClickUp https://app.clickup.com/t/86e1jqkqn",
        status: "WAITING_CLIENT",
        priority: "MEDIUM",
        dueDate: "2026-06-01",
        nextAction: "Redefinir data de publicação",
      },
      {
        title: "[Story] 03/06 — Erro comum: postar sem CTA",
        description:
          "Story próprio agendado. Fonte: ClickUp https://app.clickup.com/t/86e1jqkkk",
        status: "IN_PROGRESS",
        priority: "MEDIUM",
        dueDate: "2026-06-03",
        nextAction: "Confirmar arte e publicar",
      },
      {
        title:
          "[Feed] 24/06 — Landing page, WhatsApp e redes sociais: como os 3 geram clientes juntos",
        description:
          "Post feed planejado. Fonte: ClickUp https://app.clickup.com/t/86e1tnx5g",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-24",
        nextAction: "Criar arte e legenda",
      },
      {
        title:
          "[Feed] 26/06 — O que a LeadForge faz por pequenos negócios e como pode ajudar o seu",
        description:
          "Post feed planejado. Fonte: ClickUp https://app.clickup.com/t/86e1tnxxk",
        status: "TODO",
        priority: "MEDIUM",
        dueDate: "2026-06-26",
        nextAction: "Criar arte e legenda",
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

async function main() {
  console.log("🚀 LeadForge OS — Migração ClickUp\n");

  for (const clientData of DATA) {
    const { tasks, ...clientFields } = clientData;

    // Idempotente: verifica pelo nome exato (não há unique no campo)
    const existing = await prisma.client.findFirst({
      where: { companyName: clientFields.companyName, deletedAt: null },
    });

    let client;
    if (existing) {
      client = existing;
      console.log(`  ↩  Cliente já existe: ${client.companyName}`);
    } else {
      client = await prisma.client.create({
        data: {
          ...clientFields,
          startDate: new Date(),
        },
      });
      console.log(`  ✅ Cliente criado: ${client.companyName}`);
    }

    // Conta tarefas já existentes para esse cliente (por título exato)
    const existingTitles = new Set(
      (
        await prisma.task.findMany({
          where: { clientId: client.id, deletedAt: null },
          select: { title: true },
        })
      ).map((t) => t.title),
    );

    // Busca a maior posição atual em cada coluna para evitar colisão
    const positionMap: Record<string, number> = {};

    for (const taskData of tasks) {
      if (existingTitles.has(taskData.title)) {
        console.log(
          `     ↩  Tarefa já existe: ${taskData.title.slice(0, 60)}`,
        );
        continue;
      }

      const col = taskData.status;
      if (positionMap[col] === undefined) {
        const last = await prisma.task.findFirst({
          where: { clientId: client.id, status: col, deletedAt: null },
          orderBy: { position: "desc" },
          select: { position: true },
        });
        positionMap[col] = (last?.position ?? -1) + 1;
      } else {
        positionMap[col]++;
      }

      await prisma.task.create({
        data: {
          title: taskData.title,
          description: taskData.description,
          status: taskData.status,
          priority: taskData.priority,
          dueDate: taskData.dueDate ? new Date(taskData.dueDate) : undefined,
          nextAction: taskData.nextAction,
          clientId: client.id,
          position: positionMap[col],
        },
      });

      console.log(
        `     ✅ [${taskData.status.padEnd(14)}] ${taskData.title.slice(0, 60)}`,
      );
    }
  }

  const totals = await Promise.all([
    prisma.client.count({ where: { deletedAt: null } }),
    prisma.task.count({ where: { deletedAt: null } }),
  ]);

  console.log(
    `\n✨ Migração concluída — ${totals[0]} clientes · ${totals[1]} tarefas no banco.\n`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../src/lib/tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre o repair de produção (scripts/repair-production-data.ts): idempotência
 * (rodar duas vezes não duplica nem re-toca dado já reconciliado), guarda de
 * "não sobrescrever" em campos que outra coisa já preencheu, o caso do
 * SitePackage desconhecido (placements nunca inventado), interrupção do
 * `--apply` quando uma fase falha, e que `--check` nunca escreve.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repair-production-data.integration
 */
import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { runRepair, PHASES, type PhaseDef } from "./repair-production-data";

/**
 * Timeout do ARQUIVO, não de um caso: quase todo teste aqui roda `runRepair`
 * inteiro (~10 fases, dezenas de round-trips ao Postgres) — e a maioria roda
 * DUAS vezes, porque idempotência só se prova repetindo. Medido, cada caso
 * leva de 6s a 13s contra um Postgres em container.
 *
 * O padrão de 5s do Vitest não cobre isso: o arquivo passava por margem e
 * virava vermelho quando a máquina estava mais carregada, sem nenhuma
 * asserção falhar — só o relógio. Um teste que depende da velocidade da
 * máquina não mede o que diz medir.
 */
vi.setConfig({ testTimeout: 60_000 });

const createdUserIds: string[] = [];
const createdTenantIds: string[] = [];
const createdWaInboxConversationIds: string[] = [];
const createdWaMessageIds: string[] = [];
const createdSitePackageIds: string[] = [];
const createdTaskIds: string[] = [];
const createdDealIds: string[] = [];
const createdPipelineIds: string[] = [];

afterEach(async () => {
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  const pipelineIds = createdPipelineIds.splice(0);
  if (pipelineIds.length) {
    await prisma.pipelineStage.deleteMany({
      where: { pipelineId: { in: pipelineIds } },
    });
    await prisma.pipeline.deleteMany({ where: { id: { in: pipelineIds } } });
  }

  const sitePackageIds = createdSitePackageIds.splice(0);
  if (sitePackageIds.length) {
    await prisma.sitePackage.deleteMany({
      where: { id: { in: sitePackageIds } },
    });
  }

  const waMessageIds = createdWaMessageIds.splice(0);
  if (waMessageIds.length) {
    await prisma.waMessage.deleteMany({ where: { id: { in: waMessageIds } } });
  }

  const waInboxConversationIds = createdWaInboxConversationIds.splice(0);
  if (waInboxConversationIds.length) {
    await prisma.waInboxConversation.deleteMany({
      where: { id: { in: waInboxConversationIds } },
    });
  }

  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }

  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }

  const tenantIds = createdTenantIds.splice(0);
  if (tenantIds.length) {
    await prisma.channelAccount.deleteMany({
      where: { tenantId: { in: tenantIds } },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
});

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `repair-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Usuário de teste (repair)",
      role: "colaborador",
      spaces: ["marketing"],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

/**
 * `runRepair("apply")` reexecutado quando uma fase falha por violação
 * TRANSITÓRIA de FK/unicidade (23503/23505) — só acontece numa suíte de
 * ~150 arquivos rodando em paralelo no MESMO Postgres compartilhado (ex.:
 * outro arquivo cria/apaga um `User` entre a leitura e a gravação da fase
 * "tenant-memberships", que varre TODOS os Users por design). Nunca
 * acontece numa execução real de produção (roda sozinha, sem centenas de
 * processos concorrentes mutando as mesmas tabelas). NÃO mascara bug real:
 * só reexecuta quando a mensagem de erro é claramente uma violação de
 * constraint; qualquer outro motivo é devolvido como está pro teste falhar.
 */
async function applyResilientToTestConcurrency(
  maxAttempts = 3,
): ReturnType<typeof runRepair> {
  let last: Awaited<ReturnType<typeof runRepair>> | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    last = await runRepair("apply");
    if (!last.failedAt) return last;
    const failed = last.outcomes.find((o) => o.phase === last!.failedAt);
    const transient = /constraint|violat|foreign key|unique/i.test(
      failed?.error ?? "",
    );
    if (!transient) return last;
  }
  return last!;
}

describe("repair de produção — idempotência geral", () => {
  it("1. segunda execução de --apply não duplica o que este teste criou, e nenhuma fase falha", async () => {
    // As fases do repair varrem o TENANT INTEIRO (é o próprio propósito do
    // script) — num CI de suíte completa, OUTROS arquivos de teste criam
    // Deal/User/etc. no MESMO Postgres compartilhado, em paralelo, entre as
    // duas chamadas abaixo. Por isso este teste NÃO afirma "affected é
    // sempre 0 na 2ª chamada" (isso já foi observado quebrar no CI por
    // atividade concorrente legítima de outro arquivo — não é bug do
    // repair). Em vez disso prova o que de fato importa: nenhuma fase FALHA
    // na 2ª chamada, e o fixture criado por ESTE teste (a membership do
    // usuário abaixo) não duplica. Idempotência por-fase, escopada e sem
    // depender do estado global do banco, já é coberta pelos testes 2/3/4
    // abaixo.
    const user = await createTestUser();

    const first = await applyResilientToTestConcurrency();
    expect(first.failedAt).toBeUndefined();

    const membershipCountAfterFirst = await prisma.tenantMembership.count({
      where: { tenantId: "leadforge", userId: user.id },
    });
    expect(membershipCountAfterFirst).toBe(1);

    const second = await applyResilientToTestConcurrency();
    expect(second.failedAt).toBeUndefined();
    for (const outcome of second.outcomes) {
      expect(outcome.error).toBeUndefined();
    }

    const membershipCountAfterSecond = await prisma.tenantMembership.count({
      where: { tenantId: "leadforge", userId: user.id },
    });
    expect(membershipCountAfterSecond).toBe(1); // não duplicou na 2ª chamada
    // Sem prazo próprio: herda o do arquivo. O 15s que havia aqui era a
    // mesma aposta na velocidade da máquina — foi medido em 12,9s.
  });

  it("2. Tenant 'leadforge' reparado previamente não duplica", async () => {
    await prisma.tenant.upsert({
      where: { id: "leadforge" },
      update: {},
      create: { id: "leadforge", slug: "leadforge", name: "LeadForge" },
    });

    await applyResilientToTestConcurrency();

    const count = await prisma.tenant.count({ where: { id: "leadforge" } });
    expect(count).toBe(1);
  });

  it("3. dado já reconciliado não é sobrescrito (SLA de WaInboxConversation)", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    const chatJid = `55999${Date.now()}@s.whatsapp.net`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    const sentinel = new Date("2020-01-01T00:00:00.000Z");
    const conversation = await prisma.waInboxConversation.create({
      data: { tenantId, space, chatJid, firstInboundAt: sentinel },
    });
    createdWaInboxConversationIds.push(conversation.id);

    // Mensagem inbound que, se a fase recalculasse, geraria um firstInboundAt
    // BEM diferente do sentinel gravado acima.
    const chat = await prisma.waChat.create({
      data: { tenantId, space, jid: chatJid, name: "Contato de teste" },
    });
    const message = await prisma.waMessage.create({
      data: {
        tenantId,
        space,
        chatRowId: chat.id,
        chatJid,
        waMessageId: randomUUID(),
        fromMe: false,
        timestamp: new Date(),
        text: "oi",
        type: "text",
      },
    });
    createdWaMessageIds.push(message.id);

    await applyResilientToTestConcurrency();

    const reloaded = await prisma.waInboxConversation.findUnique({
      where: { id: conversation.id },
    });
    expect(reloaded?.firstInboundAt?.toISOString()).toBe(
      sentinel.toISOString(),
    );

    await prisma.waChat.delete({ where: { id: chat.id } }).catch(() => {});
  });

  it("4. SitePackage desconhecido nunca recebe placement inventado", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    const unknown = await prisma.sitePackage.create({
      data: {
        tenantId,
        space,
        category: "PACOTES_DIGITAIS",
        name: "Pacote desconhecido de teste",
        slug: `desconhecido-${randomUUID()}`,
        ctaLabel: "Solicitar proposta",
        placements: [],
      },
    });
    createdSitePackageIds.push(unknown.id);

    await applyResilientToTestConcurrency();

    const reloaded = await prisma.sitePackage.findUnique({
      where: { id: unknown.id },
    });
    expect(reloaded?.placements).toEqual([]);
    expect(reloaded?.comboId).toBeNull();
    expect(reloaded?.updatedAt.getTime()).toBe(unknown.updatedAt.getTime());
  });

  it("5. falha em uma fase interrompe --apply — fases seguintes não rodam", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    const task = await prisma.task.create({
      data: { tenantId, space, title: "Tarefa de teste (repair)" },
    });
    createdTaskIds.push(task.id);
    const user = await createTestUser();
    const entry = await prisma.taskTimeEntry.create({
      data: {
        tenantId,
        space,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 60,
        startedAt: new Date(),
        endedAt: new Date(),
        createdById: user.id,
      },
    });

    const brokenPhase: PhaseDef = {
      id: "broken-phase-de-teste",
      label: "Fase quebrada (só para este teste)",
      gap: async () => 1,
      apply: async () => {
        throw new Error("falha proposital do teste");
      },
    };

    const taskTimeEntryPhase = PHASES.find((p) => p.id === "task-time-entry")!;
    const wellBehavedPhase = PHASES.find((p) => p.id === "wa-department")!;

    const result = await runRepair("apply", {
      phases: [wellBehavedPhase, brokenPhase, taskTimeEntryPhase],
    });

    expect(result.failedAt).toBe("broken-phase-de-teste");
    expect(result.outcomes).toHaveLength(2); // a 3ª fase (task-time-entry) nunca roda
    expect(result.outcomes[0].error).toBeUndefined();
    expect(result.outcomes[1].error).toBe("falha proposital do teste");

    // Prova concreta de que a fase seguinte (task-time-entry) não rodou:
    // performedById continua null mesmo com createdById preenchido.
    const reloaded = await prisma.taskTimeEntry.findUnique({
      where: { id: entry.id },
    });
    expect(reloaded?.performedById).toBeNull();
  });

  it("6. --check nunca escreve — mesmo com gaps reais presentes", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    // Gap real (WaChat sem ChannelAccount correspondente) para garantir que
    // a fase relevante tem algo a reportar durante o --check.
    const chat = await prisma.waChat.create({
      data: {
        tenantId,
        space,
        jid: `check-${randomUUID()}@s.whatsapp.net`,
        name: "Contato",
      },
    });

    const before = {
      channelAccounts: await prisma.channelAccount.count(),
      contacts: await prisma.contact.count(),
      conversations: await prisma.conversation.count(),
      messages: await prisma.message.count(),
      tenants: await prisma.tenant.count(),
      tenantMemberships: await prisma.tenantMembership.count(),
    };

    const result = await runRepair("check");
    expect(result.failedAt).toBeUndefined();
    for (const outcome of result.outcomes) {
      expect(outcome.affected).toBe(0);
      expect(outcome.before).toBe(outcome.after);
    }
    // Ao menos uma fase deve ter detectado o gap real criado acima.
    const channelPhase = result.outcomes.find(
      (o) => o.phase === "channel-legacy",
    );
    expect(channelPhase && channelPhase.before).toBeGreaterThan(0);

    const after = {
      channelAccounts: await prisma.channelAccount.count(),
      contacts: await prisma.contact.count(),
      conversations: await prisma.conversation.count(),
      messages: await prisma.message.count(),
      tenants: await prisma.tenant.count(),
      tenantMemberships: await prisma.tenantMembership.count(),
    };
    expect(after).toEqual(before);

    await prisma.waChat.delete({ where: { id: chat.id } }).catch(() => {});
  });
});

describe("repair de produção — não colide com dados já criados pelo app de verdade", () => {
  it("Pipeline/PipelineStage: linha existente com id 'de verdade' (cuid, não o md5 determinístico) não quebra o apply nem duplica", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    const deal = await prisma.deal.create({
      data: { tenantId, space, title: "Negócio de teste" },
    });
    createdDealIds.push(deal.id);

    // Simula um Pipeline default + PipelineStage "novo_lead" criados pelo
    // APP DE VERDADE (id cuid comum — nunca o md5 determinístico do repair).
    // É exatamente o cenário que derrubava a suíte completa no CI: outro
    // arquivo de teste já tinha criado isso pra mesma combinação
    // (tenantId, space), com um "id" diferente do que o repair calcularia.
    const realPipeline = await prisma.pipeline.create({
      data: {
        tenantId,
        space,
        name: "Comercial",
        isDefault: true,
        order: 0,
        active: true,
      },
    });
    createdPipelineIds.push(realPipeline.id);
    await prisma.pipelineStage.create({
      data: {
        pipelineId: realPipeline.id,
        name: "Novo Lead",
        slug: "novo_lead",
        category: "NEW_LEAD",
        order: 0,
        isInitial: true,
        active: true,
      },
    });

    const result = await applyResilientToTestConcurrency();
    expect(result.failedAt).toBeUndefined(); // não lança 23505 (pipelineId,slug)

    const pipelines = await prisma.pipeline.findMany({
      where: { tenantId, space, isDefault: true },
    });
    expect(pipelines).toHaveLength(1); // não duplicou o default
    expect(pipelines[0].id).toBe(realPipeline.id); // continua sendo o "de verdade"

    const novoLeadStages = await prisma.pipelineStage.findMany({
      where: { pipelineId: realPipeline.id, slug: "novo_lead" },
    });
    expect(novoLeadStages).toHaveLength(1); // não duplicou a etapa
  });

  it("CrmCatalogItem: item existente com id 'de verdade' não quebra o apply nem duplica", async () => {
    const tenantId = `repair-test-${randomUUID()}`;
    const space = `space-${randomUUID()}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
    });
    createdTenantIds.push(tenantId);

    const deal = await prisma.deal.create({
      data: { tenantId, space, title: "Negócio de teste" },
    });
    createdDealIds.push(deal.id);

    const realPipeline = await prisma.pipeline.create({
      data: {
        tenantId,
        space,
        name: "Comercial",
        isDefault: true,
        order: 0,
        active: true,
      },
    });
    createdPipelineIds.push(realPipeline.id);

    // Item de catálogo já criado pelo app de verdade (id cuid comum).
    await prisma.crmCatalogItem.create({
      data: {
        tenantId,
        space,
        kind: "TAG",
        name: "Prioridade",
        slug: "prioridade",
        order: 0,
        active: true,
      },
    });

    const result = await applyResilientToTestConcurrency();
    expect(result.failedAt).toBeUndefined(); // não lança 23505 (tenantId,space,kind,slug)

    const items = await prisma.crmCatalogItem.findMany({
      where: { tenantId, space, kind: "TAG", slug: "prioridade" },
    });
    expect(items).toHaveLength(1); // não duplicou

    await prisma.crmCatalogItem.deleteMany({ where: { tenantId } });
  });
});

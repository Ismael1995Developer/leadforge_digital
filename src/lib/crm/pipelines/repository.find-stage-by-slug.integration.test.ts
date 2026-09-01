/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `findUniqueActiveStageBySlug` (revisão final PR #253, item 2): a
 * função promete resolver uma etapa ATIVA — o filtro original só exigia
 * `Pipeline.active`, nunca `PipelineStage.active`, deixando uma etapa
 * desativada (mas com pipeline ativo) ser tratada como um alvo de transição
 * válido. `tenantId`/`space`/`slug` são sempre explícitos (a função nunca
 * depende de sessão) — cada teste usa um tenant sintético descartável, sem
 * precisar mockar `getCurrentTenantId`/`getActiveSpaceId`.
 */

import { randomUUID } from "crypto";
import { describe, expect, it } from "vitest";

import {
  createPipeline,
  findUniqueActiveStageBySlug,
  getDefaultPipeline,
  updateStage,
  archivePipeline,
} from "./repository";

function freshTenant() {
  return `test-tenant-${randomUUID().slice(0, 8)}`;
}

describe("findUniqueActiveStageBySlug — filtro de etapa ativa", () => {
  it("1. stage ativa (pipeline ativo): resolve", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    const pipeline = await getDefaultPipeline(tenantId, space);
    const diagnostico = pipeline.stages.find((s) => s.slug === "diagnostico");
    expect(diagnostico).toBeDefined();

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
    );
    expect(found?.id).toBe(diagnostico!.id);
  });

  it("2. stage inativa (pipeline ativo): não resolve", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    const pipeline = await getDefaultPipeline(tenantId, space);
    const diagnostico = pipeline.stages.find((s) => s.slug === "diagnostico")!;
    await updateStage(tenantId, space, diagnostico.id, { active: false });

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
    );
    expect(found).toBeNull();
  });

  it("3. stage ativa mas pipeline inativo: não resolve", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    const pipeline = await getDefaultPipeline(tenantId, space);
    await archivePipeline(tenantId, space, pipeline.id);

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
    );
    expect(found).toBeNull();
  });

  it("4. duas pipelines ativas com o mesmo slug: ambíguo, falha fechado (null)", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    // getDefaultPipeline e createPipeline semeiam os MESMOS slugs padrão
    // (PROSPECTION_STAGE_SEED) — duas pipelines ativas no mesmo espaço
    // resultam em 2 etapas ativas com slug "diagnostico".
    await getDefaultPipeline(tenantId, space);
    await createPipeline(tenantId, space, { name: "Segunda pipeline" });

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
    );
    expect(found).toBeNull();
  });

  it("5. stage inativa com options.requireActiveStage: false: resolve mesmo assim (achado do revisor automático, PR #257 — resolução da etapa de ORIGEM de concludeDiagnosis/concludeQualification não pode exigir active)", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    const pipeline = await getDefaultPipeline(tenantId, space);
    const diagnostico = pipeline.stages.find((s) => s.slug === "diagnostico")!;
    await updateStage(tenantId, space, diagnostico.id, { active: false });

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
      undefined,
      { requireActiveStage: false },
    );
    expect(found?.id).toBe(diagnostico.id);
  });

  it("6. stage inativa com options.requireActiveStage: false, mas pipeline inativo: continua não resolvendo (pipeline ativo nunca é opcional)", async () => {
    const tenantId = freshTenant();
    const space = "marketing";
    const pipeline = await getDefaultPipeline(tenantId, space);
    const diagnostico = pipeline.stages.find((s) => s.slug === "diagnostico")!;
    await updateStage(tenantId, space, diagnostico.id, { active: false });
    await archivePipeline(tenantId, space, pipeline.id);

    const found = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "diagnostico",
      undefined,
      { requireActiveStage: false },
    );
    expect(found).toBeNull();
  });
});

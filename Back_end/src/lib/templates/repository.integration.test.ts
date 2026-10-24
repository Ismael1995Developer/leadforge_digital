/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * O CRUD de MessageTemplate em si não mudou nesta entrega (JSON avançado +
 * variáveis reaproveitam o mesmo create/update de sempre — §1 do briefing:
 * "não criar novo endpoint"). Este teste confirma que o payload que o novo
 * editor JSON produz (corpo com variável moderna `{{categoria.campo}}`)
 * persiste e isola por tenant/Space exatamente como qualquer outro template,
 * e que um template com sintaxe legada continua gravado/lido sem alteração.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- templates/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createTemplate, listTemplates, getTemplate } from "./repository";

const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "myfamily";

const activeSpaceIdSpy = vi
  .spyOn(spacesServer, "getActiveSpaceId")
  .mockResolvedValue(SPACE);

const createdIds: string[] = [];

afterEach(async () => {
  const ids = createdIds.splice(0);
  if (ids.length) {
    await prisma.messageTemplate.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("MessageTemplate repository — tenant/Space e compatibilidade de payload", () => {
  it("1. template criado com variável MODERNA no corpo persiste e é lido de volta sem alteração", async () => {
    const body = "Olá {{client.contactName}}, sobre {{deal.title}}.";
    const created = await createTemplate({
      category: `Teste ${randomUUID()}`,
      title: "Template com variável moderna",
      channel: "WhatsApp",
      body,
    });
    createdIds.push(created.id);

    expect(created.body).toBe(body);
    expect(created.space).toBe(SPACE);

    const fetched = await getTemplate(created.id);
    expect(fetched?.body).toBe(body);
  });

  it("2. template com sintaxe LEGADA no corpo continua persistindo sem nenhuma conversão automática (§6)", async () => {
    const body = "Olá {{nome}}, aqui é da {{empresa}}. Combinamos {{data}}?";
    const created = await createTemplate({
      category: `Teste ${randomUUID()}`,
      title: "Template legado",
      channel: "WhatsApp",
      body,
    });
    createdIds.push(created.id);

    // Byte a byte igual ao que foi enviado — nenhuma reescrita de {{chave}}
    // legada pra {{categoria.campo}} moderna acontece na gravação.
    expect(created.body).toBe(body);
  });

  it("3. isolamento por Space: template criado em `marketing` não aparece na listagem de `myfamily`", async () => {
    const category = `Teste isolamento ${randomUUID()}`;
    const created = await createTemplate({
      category,
      title: "Só do marketing",
      channel: "WhatsApp",
      body: "Corpo qualquer",
    });
    createdIds.push(created.id);

    const sameSpace = await listTemplates({ category });
    expect(sameSpace.map((t) => t.id)).toContain(created.id);

    activeSpaceIdSpy.mockResolvedValueOnce(OTHER_SPACE);
    const otherSpace = await listTemplates({ category });
    expect(otherSpace.map((t) => t.id)).not.toContain(created.id);

    activeSpaceIdSpy.mockResolvedValueOnce(OTHER_SPACE);
    const fetchedFromOtherSpace = await getTemplate(created.id);
    expect(fetchedFromOtherSpace).toBeNull();
  });
});

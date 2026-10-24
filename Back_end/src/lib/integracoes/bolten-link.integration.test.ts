/**
 * Vínculo Cliente ↔ Projeto Bolten contra Postgres real, com a Bolten
 * substituída por uma fonte falsa (nenhum teste alcança a API real).
 *
 * O que só aparece com banco: o enum BOLTEN, o índice parcial que impede o
 * mesmo projeto em dois clientes ativos, o soft delete liberando o projeto e
 * o escopo tenant + espaço barrando cliente alheio.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import * as spacesServer from "@backend/lib/spaces/server";
import { BoltenError } from "@backend/lib/integracoes/bolten";
import {
  getBoltenStatus,
  linkBoltenProject,
  listBoltenProjectsForClient,
  unlinkBoltenProject,
  type BoltenClientScope,
  type BoltenProjectSource,
} from "./bolten-link";
import { deleteIntegration } from "./repository";

const TENANT = "c-bolten-link";
const SPACE = "marketing";
const NOW = new Date("2026-10-07T18:00:00.000Z");

const clientIds: string[] = [];

async function novoCliente(
  over: { tenantId?: string; space?: string } = {},
): Promise<BoltenClientScope> {
  const c = await prisma.client.create({
    data: {
      tenantId: over.tenantId ?? TENANT,
      space: over.space ?? SPACE,
      companyName: `Cliente ${randomUUID().slice(0, 8)}`,
    },
  });
  clientIds.push(c.id);
  return { tenantId: TENANT, space: SPACE, clientId: c.id };
}

function projeto(name = "Projeto") {
  return { id: randomUUID(), name: `${name} ${randomUUID().slice(0, 4)}` };
}

function fonte(
  projects: { id: string; name: string }[],
  opts: { truncated?: boolean; total?: number; error?: BoltenError } = {},
) {
  return {
    isConfigured: () => true,
    listProjects: vi.fn(async () => {
      if (opts.error) throw opts.error;
      return {
        items: projects.map((p) => ({ ...p, createdAt: undefined })),
        pagination: {
          page: 1,
          limit: projects.length,
          total: opts.total ?? projects.length,
        },
        truncated: opts.truncated ?? false,
      };
    }),
  } satisfies BoltenProjectSource;
}

async function vinculos(clientId: string) {
  return prisma.clientIntegration.findMany({
    where: { clientId, platform: "BOLTEN" },
  });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const ids = clientIds.splice(0);
  if (ids.length) {
    await prisma.clientIntegrationLinkEvent.deleteMany({
      where: { clientId: { in: ids } },
    });
  }
  if (ids.length) {
    await prisma.clientIntegration.deleteMany({
      where: { clientId: { in: ids } },
    });
    await prisma.client.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("banco", () => {
  it("BOLTEN é aceito no enum e o mesmo projeto não fica ativo em dois clientes", async () => {
    const a = await novoCliente();
    const b = await novoCliente();
    const id = randomUUID();
    const row = (clientId: string) => ({
      tenantId: TENANT,
      space: SPACE,
      clientId,
      platform: "BOLTEN" as const,
      externalId: id,
    });

    await prisma.clientIntegration.create({ data: row(a.clientId) });
    await expect(
      prisma.clientIntegration.create({ data: row(b.clientId) }),
    ).rejects.toMatchObject({ code: "P2002" });

    // Apagado logicamente libera o projeto para outro cliente.
    await prisma.clientIntegration.updateMany({
      where: { clientId: a.clientId },
      data: { deletedAt: new Date() },
    });
    await expect(
      prisma.clientIntegration.create({ data: row(b.clientId) }),
    ).resolves.toMatchObject({ externalId: id });
  });
});

describe("linkBoltenProject", () => {
  it("grava só o project_id confirmado na lista real, com nome e validação", async () => {
    const scope = await novoCliente();
    const p = projeto("Loja");
    const source = fonte([projeto(), p]);

    const status = await linkBoltenProject(
      scope,
      ` ${p.id} `,
      null,
      source,
      NOW,
    );

    expect(status.link).toEqual({
      projectId: p.id,
      projectName: p.name,
      validatedAt: NOW.toISOString(),
    });
    const [row] = await vinculos(scope.clientId);
    expect(row).toMatchObject({
      tenantId: TENANT,
      space: SPACE,
      externalId: p.id,
      status: "CONNECTED",
      config: { validatedAt: NOW.toISOString() },
    });
  });

  it("projectId fora da lista real ou malformado é recusado e nada é salvo", async () => {
    const scope = await novoCliente();
    const source = fonte([projeto()]);

    await expect(
      linkBoltenProject(scope, randomUUID(), null, source),
    ).rejects.toThrow(/não pertence à conta Bolten/);
    const malformado = fonte([projeto()]);
    await expect(
      linkBoltenProject(scope, "../projects/x", null, malformado),
    ).rejects.toThrow(/Projeto Bolten inválido/);
    // Malformado nem chega à Bolten.
    expect(malformado.listProjects).not.toHaveBeenCalled();
    expect(await vinculos(scope.clientId)).toHaveLength(0);
  });

  it("lista truncada sem o projeto: recusa sem confirmar", async () => {
    const scope = await novoCliente();
    const source = fonte([projeto()], { truncated: true, total: 250 });
    await expect(
      linkBoltenProject(scope, randomUUID(), null, source),
    ).rejects.toThrow(/só parte da lista/);
  });

  it("projeto de outro cliente é recusado (409)", async () => {
    const a = await novoCliente();
    const b = await novoCliente();
    const p = projeto();
    await linkBoltenProject(a, p.id, null, fonte([p]));

    await expect(
      linkBoltenProject(b, p.id, null, fonte([p])),
    ).rejects.toMatchObject({ status: 409 });
    expect(await vinculos(b.clientId)).toHaveLength(0);
  });

  it("troca de vínculo: uma linha só por cliente e o projeto anterior fica livre", async () => {
    const a = await novoCliente();
    const b = await novoCliente();
    const antigo = projeto();
    const novo = projeto();
    const source = fonte([antigo, novo]);

    await linkBoltenProject(a, antigo.id, null, source);
    await linkBoltenProject(a, novo.id, null, source);
    const rows = await vinculos(a.clientId);
    expect(rows).toHaveLength(1);
    expect(rows[0].externalId).toBe(novo.id);

    await expect(
      linkBoltenProject(b, antigo.id, null, source),
    ).resolves.toMatchObject({ link: { projectId: antigo.id } });
  });

  it("religar depois de desvincular revive a mesma linha", async () => {
    const scope = await novoCliente();
    const p = projeto();
    const source = fonte([p]);
    await linkBoltenProject(scope, p.id, null, source);
    await unlinkBoltenProject(scope, null);
    await linkBoltenProject(scope, p.id, null, source);

    const rows = await vinculos(scope.clientId);
    expect(rows).toHaveLength(1);
    expect(rows[0].deletedAt).toBeNull();
  });
});

describe("escopo tenant + espaço", () => {
  it("cliente de outro tenant ou de outro espaço não é encontrado", async () => {
    const outroTenant = await novoCliente({ tenantId: "c-bolten-outro" });
    const outroEspaco = await novoCliente({ space: "solar" });
    const p = projeto();

    for (const scope of [outroTenant, outroEspaco]) {
      const source = fonte([p]);
      await expect(
        linkBoltenProject(scope, p.id, null, source),
      ).rejects.toMatchObject({ status: 404 });
      await expect(getBoltenStatus(scope, source)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        listBoltenProjectsForClient(scope, source),
      ).rejects.toMatchObject({ status: 404 });
      // Nem chega a consultar a Bolten.
      expect(source.listProjects).not.toHaveBeenCalled();
    }
    expect(await vinculos(outroTenant.clientId)).toHaveLength(0);
    expect(await vinculos(outroEspaco.clientId)).toHaveLength(0);
  });
});

describe("listBoltenProjectsForClient", () => {
  it("marca o vínculo atual e o de outro cliente, sem dizer qual", async () => {
    const a = await novoCliente();
    const b = await novoCliente();
    const meu = projeto();
    const alheio = projeto();
    const livre = projeto();
    const source = fonte([meu, alheio, livre], { truncated: true, total: 120 });
    await linkBoltenProject(a, meu.id, null, source);
    await linkBoltenProject(b, alheio.id, null, source);

    const list = await listBoltenProjectsForClient(a, source);
    expect(list.truncated).toBe(true);
    expect(list.total).toBe(120);
    expect(list.projects).toEqual([
      { id: meu.id, name: meu.name, linkedTo: "THIS" },
      { id: alheio.id, name: alheio.name, linkedTo: "OTHER" },
      { id: livre.id, name: livre.name, linkedTo: null },
    ]);
  });

  it.each([
    ["CONFIG_ERROR", 503],
    ["RATE_LIMIT", 429],
    ["INVALID_RESPONSE", 503],
    ["NETWORK_ERROR", 503],
  ] as const)(
    "Bolten com %s responde %i, com a mensagem fixa",
    async (code, status) => {
      const scope = await novoCliente();
      const error = new BoltenError({ code });
      await expect(
        listBoltenProjectsForClient(scope, fonte([], { error })),
      ).rejects.toMatchObject({ status, message: error.message });
    },
  );
});

describe("unlinkBoltenProject", () => {
  it("soft delete local, sem nenhuma chamada de rede", async () => {
    const scope = await novoCliente();
    const p = projeto();
    await linkBoltenProject(scope, p.id, null, fonte([p]));
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await unlinkBoltenProject(scope, null);

    expect(fetchSpy).not.toHaveBeenCalled();
    const [row] = await vinculos(scope.clientId);
    expect(row.deletedAt).not.toBeNull();
    expect(row.externalId).toBe(p.id);
    expect((await getBoltenStatus(scope, fonte([]))).link).toBeNull();
  });

  it("sem vínculo ativo responde 404", async () => {
    const scope = await novoCliente();
    await expect(unlinkBoltenProject(scope, null)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("rota genérica de integrações", () => {
  it("não desfaz o vínculo Bolten (só a rota própria, de admin)", async () => {
    const scope = await novoCliente();
    const p = projeto();
    await linkBoltenProject(scope, p.id, null, fonte([p]));
    vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

    await expect(
      deleteIntegration(scope.clientId, "BOLTEN"),
    ).rejects.toMatchObject({ status: 400 });
    expect((await vinculos(scope.clientId))[0].deletedAt).toBeNull();
  });
});

describe("histórico append-only do vínculo (4D.2)", () => {
  const events = (clientId: string) =>
    prisma.clientIntegrationLinkEvent.findMany({
      where: { clientId, platform: "BOLTEN" },
      orderBy: [{ occurredAt: "asc" }, { kind: "desc" }],
    });

  it("vincular grava LINKED; repetir o mesmo projeto não grava de novo", async () => {
    const scope = await novoCliente();
    const p = projeto();
    const source = fonte([p]);

    await linkBoltenProject(scope, p.id, null, source, NOW);
    await linkBoltenProject(scope, p.id, null, source, NOW);

    const rows = await events(scope.clientId);
    expect(rows.map((e) => [e.kind, e.externalId])).toEqual([["LINKED", p.id]]);
    expect(rows[0]).toMatchObject({ tenantId: TENANT, space: SPACE });
  });

  it("trocar de projeto grava UNLINKED do antigo e LINKED do novo; desvincular fecha", async () => {
    const scope = await novoCliente();
    const a = projeto("A");
    const b = projeto("B");
    const source = fonte([a, b]);

    await linkBoltenProject(scope, a.id, "u1", source, NOW);
    await linkBoltenProject(
      scope,
      b.id,
      "u1",
      source,
      new Date(NOW.getTime() + 86_400_000),
    );
    await unlinkBoltenProject(scope, "u1");

    const rows = await events(scope.clientId);
    expect(rows.map((e) => [e.kind, e.externalId])).toEqual([
      ["LINKED", a.id],
      ["UNLINKED", a.id],
      ["LINKED", b.id],
      ["UNLINKED", b.id],
    ]);
    expect(rows.every((e) => e.actorId === "u1")).toBe(true);
  });

  it("revincular depois de desvincular grava novo LINKED (a linha é reaproveitada, o histórico não)", async () => {
    const scope = await novoCliente();
    const p = projeto();
    const source = fonte([p]);

    await linkBoltenProject(scope, p.id, null, source, NOW);
    await unlinkBoltenProject(scope, null);
    await linkBoltenProject(
      scope,
      p.id,
      null,
      source,
      // Depois do desvínculo (que usa o relógio real).
      new Date(Date.now() + 86_400_000),
    );

    const kinds = (await events(scope.clientId)).map((e) => e.kind);
    expect(kinds).toEqual(["LINKED", "UNLINKED", "LINKED"]);
    // Uma só linha de ClientIntegration serviu aos três eventos.
    expect(await vinculos(scope.clientId)).toHaveLength(1);
  });
});

/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre o hotfix PR 6-0 (IDOR): `listProposalVersions` filtrava só por
 * `proposalId` + `tenantId` (constante fixa), nunca por `space` — qualquer
 * usuário autenticado conseguia ler o histórico de versão (título/itens/
 * total/desconto/cálculo) de uma proposta de OUTRO space só sabendo/
 * adivinhando o id. Corrigido reaproveitando `getProposal` (que já resolve
 * `space` no servidor via `getActiveSpaceId()`, nunca confia no browser)
 * pra validar id+tenantId+space+deletedAt:null ANTES de listar as versões.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { listProposalVersions } from "./repository";

function useSpace(space: string) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(space as never);
}

const proposalIds: string[] = [];
const versionIds: string[] = [];

async function createProposalWithVersion(
  tenantId: string,
  space: string,
  overrides: { title?: string } = {},
) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId,
      space,
      title: overrides.title ?? `Proposta teste versões ${randomUUID()}`,
      items: [],
      total: 1000,
    },
  });
  proposalIds.push(proposal.id);

  const version = await prisma.proposalVersion.create({
    data: {
      tenantId,
      proposalId: proposal.id,
      version: 1,
      snapshot: {
        title: proposal.title,
        items: [],
        total: 1000,
        discount: null,
        calculationSnapshot: null,
        status: "DRAFT",
      },
    },
  });
  versionIds.push(version.id);

  return { proposal, version };
}

afterEach(async () => {
  await prisma.proposalVersion.deleteMany({
    where: { id: { in: versionIds.splice(0) } },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
});

describe("listProposalVersions — escopo de space (hotfix PR 6-0, IDOR)", () => {
  it("1. mesmo tenant + mesmo space: permite e devolve a versão", async () => {
    useSpace("marketing");
    const { proposal, version } = await createProposalWithVersion(
      "leadforge",
      "marketing",
    );

    const result = await listProposalVersions(proposal.id);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(version.id);
  });

  it("2. mesmo tenant + OUTRO space: nega (não encontrada)", async () => {
    const { proposal } = await createProposalWithVersion("leadforge", "solar");

    useSpace("marketing"); // sessão está em "marketing", proposta é de "solar"
    await expect(listProposalVersions(proposal.id)).rejects.toThrow(
      /não encontrada/,
    );
  });

  it("3. outro tenant: nega (não encontrada)", async () => {
    const { proposal } = await createProposalWithVersion(
      "outro-tenant-qualquer",
      "marketing",
    );

    useSpace("marketing");
    await expect(listProposalVersions(proposal.id)).rejects.toThrow(
      /não encontrada/,
    );
  });

  it("4. proposal inexistente: nega (não encontrada)", async () => {
    useSpace("marketing");
    await expect(
      listProposalVersions(`nao-existe-${randomUUID()}`),
    ).rejects.toThrow(/não encontrada/);
  });

  it("5. conteúdo da versão nunca vaza cross-space: erro não carrega snapshot/título", async () => {
    const { proposal } = await createProposalWithVersion("leadforge", "solar", {
      title: "Proposta sigilosa do space solar",
    });

    useSpace("marketing");
    try {
      await listProposalVersions(proposal.id);
      expect.unreachable();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      expect(message).not.toContain("Proposta sigilosa do space solar");
      expect(message).toMatch(/não encontrada/);
    }
  });
});

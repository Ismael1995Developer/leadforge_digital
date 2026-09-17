/**
 * Escopo do Precifica — o que está garantido hoje, e o que não está.
 *
 * Parâmetros de precificação são POR ESPAÇO (decisão 2026-07-22: cada aba é um
 * sistema independente). Isto prova que um espaço não lê os parâmetros do
 * outro, nem herda custo de outro espaço.
 *
 * O que este teste NÃO prova, e é preciso dizer: isolamento entre TENANTS.
 * `src/lib/precifica/repository.ts` ainda declara `const TENANT_ID =
 * "leadforge"`. Com um cliente só isso nunca doeu; num segundo inquilino, ele
 * leria os parâmetros do primeiro. Está inventariado em
 * `docs/inventario-tenant-fixo-2026-09-16.md` como trabalho separado — e o
 * teste abaixo falha de propósito se alguém achar que resolveu sem resolver.
 *
 * Como rodar localmente:
 *   npm run test -- precifica/escopo
 */

import { readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { getActiveSpaceId } from "@/lib/spaces/server";
import { prisma } from "@/lib/prisma";
import { getPricingSettings } from "./repository";

const criados: string[] = [];

afterEach(async () => {
  if (criados.length) {
    await prisma.pricingSettings.deleteMany({
      where: { id: { in: criados.splice(0) } },
    });
  }
});

describe("Precifica — isolamento por espaço", () => {
  it("cada espaço tem os seus parâmetros; um não enxerga o outro", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const marketing = await getPricingSettings();
    criados.push(marketing.id);

    vi.mocked(getActiveSpaceId).mockResolvedValue("solar");
    const solar = await getPricingSettings();
    criados.push(solar.id);

    expect(marketing.space).toBe("marketing");
    expect(solar.space).toBe("solar");
    expect(marketing.id).not.toBe(solar.id);
  });

  it("alterar um espaço não move o outro", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const antes = await getPricingSettings();
    criados.push(antes.id);

    await prisma.pricingSettings.update({
      where: { id: antes.id },
      data: { productiveHoursMonth: 123 },
    });

    vi.mocked(getActiveSpaceId).mockResolvedValue("solar");
    const outro = await getPricingSettings();
    criados.push(outro.id);
    expect(outro.productiveHoursMonth).not.toBe(123);
  });
});

describe("Precifica — limite conhecido de tenant", () => {
  it("o tenant AINDA é fixo no repositório (guarda contra falso 'resolvido')", () => {
    // Guarda de arquitetura, no mesmo espírito de permission-matrix.test.ts:
    // lê a fonte e afirma o estado REAL. Quando o inventário for executado e
    // o tenant passar a ser resolvido, este teste falha — e quem o corrigir
    // atualiza a documentação junto, em vez de deixar a dívida invisível.
    const fonte = readFileSync("src/lib/precifica/repository.ts", "utf8");
    expect(fonte).toContain('const TENANT_ID = "leadforge"');
  });
});

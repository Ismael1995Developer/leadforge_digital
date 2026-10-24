/**
 * Escopo do Precifica — espaço E tenant.
 *
 * Parâmetros de precificação são por ESPAÇO (decisão 2026-07-22: cada aba é um
 * sistema independente) e, desde o hotfix financeiro, por TENANT resolvido no
 * servidor em vez da constante `TENANT_ID = "leadforge"` que existia em cinco
 * arquivos deste módulo.
 *
 * Os testes usam a porta explícita (`tenantOverride`) em vez de simular
 * sessão: é o mesmo caminho que o cron e a rota de máquina usam, então o que
 * se exercita aqui é exatamente o que roda em produção fora do painel.
 *
 * Como rodar localmente:
 *   npm run test -- precifica/escopo
 */

import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// `repository.ts` importa `./tenant` → `ownership` → `@/auth`. Sem o dublê,
// carregar o módulo puxa o NextAuth inteiro, que não resolve sob o Vitest.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { prisma } from "@backend/lib/prisma";
import { getPricingSettings } from "./repository";

const TENANT_A = `preco-a-${randomUUID().slice(0, 8)}`;
const TENANT_B = `preco-b-${randomUUID().slice(0, 8)}`;

afterEach(async () => {
  await prisma.pricingSettings.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: [TENANT_A, TENANT_B] } },
  });
});

describe("Precifica — isolamento por ESPAÇO", () => {
  it("cada espaço tem os seus parâmetros dentro do mesmo tenant", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const marketing = await getPricingSettings(undefined, TENANT_A);
    vi.mocked(getActiveSpaceId).mockResolvedValue("solar");
    const solar = await getPricingSettings(undefined, TENANT_A);

    expect(marketing.space).toBe("marketing");
    expect(solar.space).toBe("solar");
    expect(marketing.id).not.toBe(solar.id);
  });
});

describe("Precifica — isolamento por TENANT", () => {
  it("dois tenants no MESMO espaço não compartilham parâmetros", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const a = await getPricingSettings(undefined, TENANT_A);
    const b = await getPricingSettings(undefined, TENANT_B);

    expect(a.tenantId).toBe(TENANT_A);
    expect(b.tenantId).toBe(TENANT_B);
    expect(a.id).not.toBe(b.id);
  });

  it("alterar o tenant A não move o tenant B", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    const a = await getPricingSettings(undefined, TENANT_A);
    await prisma.pricingSettings.update({
      where: { id: a.id },
      data: { productiveHoursMonth: 123 },
    });

    const b = await getPricingSettings(undefined, TENANT_B);
    expect(b.productiveHoursMonth).not.toBe(123);
    // E o A continua com o valor dele — a leitura não é cruzada.
    const aDepois = await getPricingSettings(undefined, TENANT_A);
    expect(Number(aDepois.productiveHoursMonth)).toBe(123);
  });
});

describe("Precifica — guarda de arquitetura", () => {
  it("nenhum arquivo do módulo declara mais o tenant como constante", () => {
    // Lê a fonte e afirma o estado REAL, no mesmo espírito de
    // permission-matrix.test.ts. Antes do hotfix este teste afirmava o
    // OPOSTO, porque o tenant era fixo; agora vigia a regressão.
    for (const arquivo of [
      "repository",
      "catalogo",
      "dashboard",
      "simulacao",
      "versioning",
    ]) {
      const fonte = readFileSync(
        `Back_end/src/lib/precifica/${arquivo}.ts`,
        "utf8",
      );
      expect(fonte).not.toContain('const TENANT_ID = "leadforge"');
    }
  });

  it("as duas portas estão declaradas e nomeadas pelo que fazem", () => {
    // Sem `await import`: carregar o módulo puxaria o NextAuth inteiro.
    const fonte = readFileSync("Back_end/src/lib/precifica/tenant.ts", "utf8");
    expect(fonte).toContain("export async function resolvePricingTenantId");
    expect(fonte).toContain("export function systemPricingTenantId");
    // A porta de requisição usa o acesso resolvido no servidor, nunca uma
    // constante nem algo vindo do navegador.
    expect(fonte).toContain("getAdminAccess");
    // O nome do tenant padrão vem de `getDefaultTenantId`, nunca escrito à
    // mão. A guarda contra a constante voltar está no teste acima, sobre os
    // cinco arquivos do módulo — aqui ela só pegaria a própria docstring,
    // que cita a constante ao contar a história.
    expect(fonte).toContain("getDefaultTenantId");
  });

  it("os caminhos sem sessão declaram o tenant do sistema", () => {
    // Cron, rota de máquina e o recálculo disparado pelo Financeiro rodam sem
    // usuário. Se algum deles esquecesse de declarar, cairia na resolução por
    // sessão e quebraria em produção — silenciosamente, num best-effort.
    for (const arquivo of [
      "Front_End/src/app/api/cron/precos-recalculo/route.ts",
      "Front_End/src/app/api/machine/precifica/simular/route.ts",
      "Back_end/src/lib/financeiro/repository.ts",
    ]) {
      expect(readFileSync(arquivo, "utf8")).toContain("systemPricingTenantId");
    }
  });
});

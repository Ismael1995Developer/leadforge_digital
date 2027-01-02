/**
 * Bug-050: tenant SaaS cuja organização não tem o LeadForge Flow recebia 500
 * em `/flow` e em parte de `/api/flow/*` (`SaasCatalogError NOT_FOUND` sem
 * tratamento). Postgres de teste real; só a sessão é dublada.
 *
 *   npx vitest run "Front_End/src/app/(flow)/flow/sem-produto.integration.test.tsx"
 */
import { randomUUID } from "crypto";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
}));
vi.mock("@frontend/components/flow/FlowShell", () => ({
  FlowShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="shell">{children}</div>
  ),
}));
vi.mock("@backend/lib/saas-master-access/session", async (original) => ({
  ...(await original<
    typeof import("@backend/lib/saas-master-access/session")
  >()),
  currentFlowSupport: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/saas-catalog/repository", async (original) => {
  const actual =
    await original<typeof import("@backend/lib/saas-catalog/repository")>();
  return {
    ...actual,
    loadEffectiveRights: vi.fn(actual.loadEffectiveRights),
  };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { currentFlowSupport } from "@backend/lib/saas-master-access/session";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import FlowLayout from "./layout";
import { GET as conta } from "@/app/api/flow/conta/route";
import { GET as anuncios } from "@/app/api/flow/anuncios/route";
import { GET as novidades } from "@/app/api/flow/novidades/route";
import { POST as novidadesLidas } from "@/app/api/flow/novidades/lidas/route";
import { GET as onboarding } from "@/app/api/flow/onboarding/route";
import { GET as nps } from "@/app/api/flow/nps/route";
import { GET as chamados } from "@/app/api/flow/chamados/route";
import { GET as ideias } from "@/app/api/flow/ideias/route";
import { GET as indicacao } from "@/app/api/flow/indicacao/route";
import { GET as ajuda } from "@/app/api/flow/ajuda/route";
import { GET as notificacoes } from "@/app/api/flow/notificacoes/route";
import { GET as contagem } from "@/app/api/flow/notificacoes/contagem/route";

const AGENCY = "leadforge";
const userIds: string[] = [];
const tenantIds: string[] = [];
const orgIds: string[] = [];
const criados = { produto: "", versao: "" };
let erp = { productId: "", versionId: "" };

beforeAll(async () => {
  await prisma.tenant.upsert({
    where: { id: AGENCY },
    update: {},
    create: { id: AGENCY, slug: AGENCY, name: "LeadForge" },
  });
  let produto = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (!produto) {
    produto = await prisma.saasProduct.create({
      data: { key: "erp_juridico", name: "LegisPro" },
    });
    criados.produto = produto.id;
  }
  let versao = await prisma.saasOfferVersion.findFirst({
    where: { productId: produto.id },
  });
  if (!versao) {
    versao = await prisma.saasOfferVersion.create({
      data: {
        productId: produto.id,
        versionNumber: 1,
        limitsApproved: true,
        publishedAt: new Date(),
        snapshot: { packages: {}, modules: {} },
      },
    });
    criados.versao = versao.id;
  }
  erp = { productId: produto.id, versionId: versao.id };
});

beforeEach(() => {
  vi.mocked(currentFlowSupport).mockResolvedValue(null);
});

afterAll(async () => {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOrganizationProduct.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    // `enableLedgerCleanup` desliga as FKs, e com elas o cascade: o que
    // depende de usuário, organização e tenant sai à mão.
    await tx.saasReferralCode.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.tenantMembership.deleteMany({
      where: { userId: { in: userIds } },
    });
    await tx.user.deleteMany({ where: { id: { in: userIds } } });
    await tx.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
    await tx.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    if (criados.versao)
      await tx.saasOfferVersion.delete({ where: { id: criados.versao } });
    if (criados.produto)
      await tx.saasProduct.delete({ where: { id: criados.produto } });
  });
});

async function organizacao(opts: { erp?: boolean } = {}) {
  const id = `b050-${randomUUID().slice(0, 12)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  const org = await prisma.saasOrganization.create({
    data: { name: `Org ${id}`, tenantId: id },
  });
  orgIds.push(org.id);
  if (opts.erp) {
    await prisma.saasOrganizationProduct.create({
      data: {
        organizationId: org.id,
        productId: erp.productId,
        offerVersionId: erp.versionId,
      },
    });
  }
  return id;
}

async function entrarComo(tenantId: string, role: "owner" | "member") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@b050.test`,
      password: "x",
      name: "Pessoa de teste",
      role: "colaborador",
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role: "colaborador" },
  } as never);
  return user.id;
}

const tela = async () =>
  renderToStaticMarkup(
    (await FlowLayout({ children: <p>conteudo-do-flow</p> })) as ReactElement,
  );

describe("/flow sem o produto Flow (Bug-050)", () => {
  it("organização sem produto nenhum: aviso com saída, sem 500 nem redirecionamento", async () => {
    await entrarComo(await organizacao(), "owner");
    const html = await tela();
    expect(html).toContain("Esta organização não tem um plano ativo");
    expect(html).toContain("/api/auth/signout");
    expect(html).not.toContain("/api/saas/legispro/entrar");
    expect(html).not.toContain("conteudo-do-flow");
  });

  it("titular com erp_juridico: oferece a entrada no LegisPro e a conta", async () => {
    await entrarComo(await organizacao({ erp: true }), "owner");
    const html = await tela();
    expect(html).toContain('href="/api/saas/legispro/entrar"');
    expect(html).toContain('href="/conta/plano?produto=erp_juridico"');
    expect(html).not.toContain("não tem um plano ativo");
  });

  it("membro não titular com erp_juridico: orienta, sem link que ele não pode usar", async () => {
    await entrarComo(await organizacao({ erp: true }), "member");
    const html = await tela();
    expect(html).toContain("LegisPro");
    expect(html).not.toContain("/api/saas/legispro/entrar");
    expect(html).toContain("/api/auth/signout");
  });

  it("Master em modo suporte: mantém a faixa e não oferece entrar como o cliente", async () => {
    const tenantId = await organizacao({ erp: true });
    await entrarComo(AGENCY, "member");
    vi.mocked(currentFlowSupport).mockResolvedValue({ tenantId } as never);
    const html = await tela();
    expect(html).toContain("Sair do modo suporte");
    expect(html).not.toContain("/api/saas/legispro/entrar");
  });

  it("agência continua indo para /dashboard", async () => {
    await entrarComo(AGENCY, "member");
    await expect(tela()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("tenant com o Flow abre a casa normal", async () => {
    await entrarComo(await organizacao(), "owner");
    vi.mocked(loadEffectiveRights).mockResolvedValueOnce({
      packageCode: "free",
      promotionApplies: false,
      modules: [],
    } as never);
    expect(await tela()).toContain("conteudo-do-flow");
  });

  it("outro erro do catálogo NÃO é engolido", async () => {
    await entrarComo(await organizacao(), "owner");
    vi.mocked(loadEffectiveRights).mockRejectedValueOnce(
      new SaasCatalogError("SCOPE_MISMATCH", "produto divergente"),
    );
    await expect(tela()).rejects.toThrow("produto divergente");
  });
});

describe("/api/flow/* sem o produto Flow (Bug-050)", () => {
  it("conta, anúncios e novidades recusam com 403", async () => {
    await entrarComo(await organizacao({ erp: true }), "owner");
    for (const rota of [conta, anuncios, novidades]) {
      expect((await rota()).status).toBe(403);
    }
  });

  it("nenhuma rota de leitura responde 500", async () => {
    await entrarComo(await organizacao(), "owner");
    const req = new NextRequest("http://lf.test/api/flow/x");
    const rotas = {
      conta,
      anuncios,
      novidades,
      novidadesLidas,
      onboarding,
      nps,
      chamados,
      ideias,
      indicacao,
      ajuda,
      notificacoes,
      contagem,
    };
    const status: Record<string, number> = {};
    for (const [nome, rota] of Object.entries(rotas)) {
      const res = await (rota as (r: NextRequest) => Promise<Response>)(req);
      status[nome] = res.status;
    }
    for (const [nome, s] of Object.entries(status)) {
      expect(s, nome).toBeLessThan(500);
    }
  });

  it("outro erro do catálogo continua 500", async () => {
    await entrarComo(await organizacao(), "owner");
    vi.mocked(loadEffectiveRights).mockRejectedValueOnce(
      new SaasCatalogError("SCOPE_MISMATCH", "produto divergente"),
    );
    expect((await conta()).status).toBe(500);
  });
});

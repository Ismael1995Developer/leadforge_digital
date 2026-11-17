/**
 * Anúncios do SaaS para o cliente (Feature-019.6): quem vê o quê por pacote,
 * um por formato, dispensa por usuário e isolamento A × B × agência.
 * Justifica a exceção de `owner.ts` em `test/tenant-scope.arch.test.ts`: o
 * cliente só recebe o que o servidor seleciona e nunca o dono nem a
 * segmentação.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-announcements/announcements.integration.test.ts --maxWorkers=1
 */
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import type { CatalogModule } from "@backend/lib/saas-catalog/types";
import { GET } from "../../../../Front_End/src/app/api/flow/anuncios/route";
import { POST } from "../../../../Front_End/src/app/api/flow/anuncios/[id]/dispensar/route";
import { GET as NEWS } from "../../../../Front_End/src/app/api/flow/novidades/route";
import { GET as LEGISPRO_COMUNICACAO } from "../../../../Front_End/src/app/api/platform/legispro/comunicacao/route";
import {
  announcementStats,
  clearAnnouncementImage,
  createAnnouncement,
  getPublicAnnouncementImage,
  listAnnouncements,
  listBridgeCommunications,
  listPublicAnnouncements,
  recordAnnouncementEvent,
  setAnnouncementImage,
  updateAnnouncement,
} from "./repository";
import { GET as PUBLIC_LIST } from "../../../../Front_End/src/app/api/public/saas/anuncios/[produto]/route";
import { GET as PUBLIC_IMAGE } from "../../../../Front_End/src/app/api/public/saas/anuncio-imagem/[id]/route";
import { POST as PUBLIC_EVENT } from "../../../../Front_End/src/app/api/public/saas/anuncio-evento/[id]/route";
import { promises as fsp } from "fs";
import os from "os";
import path from "path";
import { POST as MARK_READ } from "../../../../Front_End/src/app/api/flow/novidades/lidas/route";

const RUN = `an${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const userIds: string[] = [];
const tenantIds: string[] = [];
const orgIds: string[] = [];
const announcementIds: string[] = [];
/** Pacote pago por organização (a ausência = Basic/free). */
const paidByOrg = new Map<string, "plus" | "premium">();
/** Pacote pago num produto só (`<orgId>:<produto>`), para o LegisPro (Bug-033). */
const paidByOrgProduct = new Map<string, "plus" | "premium">();

const crm: CatalogModule = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 10 },
};

beforeAll(async () => {
  // Banco dedicado de teste: parte sem anúncio algum, para a seleção ser exata.
  await prisma.saasAnnouncement.deleteMany({});
});

beforeEach(() => {
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) => {
      const paid =
        paidByOrgProduct.get(`${scope.organizationId}:${productKey}`) ??
        paidByOrg.get(scope.organizationId);
      return resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-id-interno",
          productKey,
          limitsApproved: true,
          packages: { free: [crm], plus: [crm], premium: [crm] },
          promotion: null,
        },
        promotion: null,
        paidPackage: paid
          ? {
              organizationId: scope.organizationId,
              productKey,
              offerVersionId: "oferta-id-interno",
              packageCode: paid,
              standing: "active",
              periodEndsAt: null,
            }
          : null,
        addons: [],
        usage: opts.usage ?? {},
        now: opts.now,
      });
    },
  );
});

afterEach(() => vi.mocked(auth).mockReset());

afterAll(async () => {
  await prisma.saasAnnouncement.deleteMany({
    where: { id: { in: announcementIds } },
  });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

async function organizacao(rotulo: string, paid?: "plus" | "premium") {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  const org = await prisma.saasOrganization.create({
    data: { name: `Oficina ${rotulo}`, tenantId: id },
  });
  orgIds.push(org.id);
  if (paid) paidByOrg.set(org.id, paid);
  return id;
}

async function pessoa(tenantId: string | null, master = false) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: `${RUN} pessoa`,
      role: master ? "admin" : "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
      isMasterAdmin: master,
      twoFactorEnabled: master,
    },
  });
  userIds.push(user.id);
  if (tenantId) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role: "owner", active: true },
    });
  }
  return user.id;
}

async function anuncio(
  titulo: string,
  data: Partial<
    Parameters<typeof prisma.saasAnnouncement.create>[0]["data"]
  > = {},
) {
  const row = await prisma.saasAnnouncement.create({
    data: {
      format: "STRIP",
      status: "ACTIVE",
      title: `${RUN} ${titulo}`,
      body: "Texto do anúncio",
      packages: [],
      products: [],
      ...data,
    },
  });
  announcementIds.push(row.id);
  return row.id;
}

function como(userId: string) {
  vi.mocked(auth).mockResolvedValue({
    user: { id: userId, role: "colaborador" },
  } as never);
}

async function ver(userId: string) {
  como(userId);
  const res = await GET();
  const body = await res.json();
  return { status: res.status, items: (body.items ?? []) as { id: string }[] };
}

async function dispensar(userId: string, id: string) {
  como(userId);
  return POST(
    new NextRequest(`http://localhost/api/flow/anuncios/${id}/dispensar`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) },
  );
}

const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();

describe("anúncios no /flow (019.6)", () => {
  it("segmenta por pacote: Basic, Plus e todos", async () => {
    const basic = await organizacao("basic");
    const plus = await organizacao("plus", "plus");
    const uBasic = await pessoa(basic);
    const uPlus = await pessoa(plus);
    const soBasic = await anuncio("so-basic", {
      packages: ["free"],
      format: "STRIP",
    });
    const soPlus = await anuncio("so-plus", {
      packages: ["plus"],
      format: "CORNER",
    });
    const todos = await anuncio("todos", { format: "MODAL" });

    expect(ids((await ver(uBasic)).items)).toEqual(
      ids([{ id: soBasic }, { id: todos }]),
    );
    expect(ids((await ver(uPlus)).items)).toEqual(
      ids([{ id: soPlus }, { id: todos }]),
    );
  });

  it("segmenta por produto e ignora novidades (outra tela)", async () => {
    const t = await organizacao("produto");
    const u = await pessoa(t);
    const erp = await anuncio("erp", {
      products: ["erp_juridico"],
      format: "CORNER",
    });
    const flow = await anuncio("flow", {
      products: ["leadforge_flow"],
      format: "CORNER",
      priority: 5,
    });
    const novidade = await anuncio("novidade", {
      kind: "NEWS",
      format: "MODAL",
    });
    const visiveis = ids((await ver(u)).items);
    expect(visiveis).toContain(flow);
    expect(visiveis).not.toContain(erp);
    expect(visiveis).not.toContain(novidade);
  });

  it("no máximo um por formato: vence a maior prioridade e, no empate, o mais novo", async () => {
    const t = await organizacao("formato");
    const u = await pessoa(t);
    const baixa = await anuncio("baixa", {
      format: "STRIP",
      priority: 1,
      packages: ["free"],
    });
    const alta = await anuncio("alta", {
      format: "STRIP",
      priority: 9,
      packages: ["free"],
    });
    // Datas explícitas: duas linhas no mesmo milissegundo empatam no CI.
    const velha = await anuncio("velha", {
      format: "MODAL",
      packages: ["free"],
      createdAt: new Date(Date.now() - 60_000),
    });
    const nova = await anuncio("nova", {
      format: "MODAL",
      packages: ["free"],
      createdAt: new Date(),
    });
    const visiveis = ids((await ver(u)).items);
    expect(visiveis).toContain(alta);
    expect(visiveis).not.toContain(baixa);
    expect(visiveis).toContain(nova);
    expect(visiveis).not.toContain(velha);
  });

  it("rascunho, pausado, apagado, futuro e vencido não aparecem", async () => {
    const t = await organizacao("janela");
    const u = await pessoa(t);
    const marcador = {
      packages: ["free"],
      format: "CORNER" as const,
      priority: 50,
    };
    const rascunho = await anuncio("rascunho", {
      ...marcador,
      status: "DRAFT",
    });
    const pausado = await anuncio("pausado", { ...marcador, status: "PAUSED" });
    const apagado = await anuncio("apagado", {
      ...marcador,
      deletedAt: new Date(),
    });
    const futuro = await anuncio("futuro", {
      ...marcador,
      startsAt: new Date(Date.now() + DAY),
    });
    const vencido = await anuncio("vencido", {
      ...marcador,
      endsAt: new Date(Date.now() - DAY),
    });
    const vigente = await anuncio("vigente", {
      ...marcador,
      priority: 60,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + DAY),
    });
    const visiveis = ids((await ver(u)).items);
    for (const fora of [rascunho, pausado, apagado, futuro, vencido]) {
      expect(visiveis).not.toContain(fora);
    }
    expect(visiveis).toContain(vigente);
  });

  it("a resposta tem só o necessário para exibir: sem segmentação, autor nem datas", async () => {
    const t = await organizacao("dto");
    const u = await pessoa(t);
    await anuncio("dto", {
      packages: ["free"],
      products: ["leadforge_flow"],
      format: "CORNER",
      priority: 99,
      createdById: "autor-interno",
      linkLabel: "Ver",
      linkUrl: "https://exemplo.com/oferta",
    });
    como(u);
    const body = JSON.stringify(await (await GET()).json());
    expect(body).toContain("https://exemplo.com/oferta");
    expect(body).not.toMatch(
      /packages|products|createdById|autor-interno|priority|startsAt|endsAt|tenantId|deletedAt|status/,
    );
  });

  it("dispensar vale só para o próprio usuário, é idempotente e não afeta outra organização", async () => {
    const a = await organizacao("disp-a");
    const b = await organizacao("disp-b");
    const ana = await pessoa(a);
    const beto = await pessoa(a);
    const carla = await pessoa(b);
    const id = await anuncio("dispensavel", {
      format: "MODAL",
      priority: 100,
      packages: [],
    });

    expect(ids((await ver(ana)).items)).toContain(id);
    expect((await dispensar(ana, id)).status).toBe(200);
    expect((await dispensar(ana, id)).status).toBe(200); // repetir não duplica
    expect(
      await prisma.saasAnnouncementDismissal.count({
        where: { announcementId: id, userId: ana },
      }),
    ).toBe(1);

    expect(ids((await ver(ana)).items)).not.toContain(id);
    expect(ids((await ver(beto)).items)).toContain(id); // outro membro da mesma organização
    expect(ids((await ver(carla)).items)).toContain(id); // outra organização
    expect(
      await prisma.saasAnnouncementDismissal.count({
        where: { announcementId: id, userId: { in: [beto, carla] } },
      }),
    ).toBe(0);
  });

  it("anúncio inexistente ou apagado é 404 e id malformado também", async () => {
    const t = await organizacao("404");
    const u = await pessoa(t);
    const apagado = await anuncio("apagado-404", { deletedAt: new Date() });
    expect((await dispensar(u, apagado)).status).toBe(404);
    expect((await dispensar(u, "c".repeat(25))).status).toBe(404);
    expect((await dispensar(u, "x")).status).toBe(404);
  });

  it("a agência (Master) recebe 403 e quem não está logado recebe 401", async () => {
    const master = await pessoa(null, true);
    como(master);
    expect((await GET()).status).toBe(403);
    const id = await anuncio("agencia", { format: "STRIP" });
    expect((await dispensar(master, id)).status).toBe(403);
    expect(
      await prisma.saasAnnouncementDismissal.count({
        where: { userId: master },
      }),
    ).toBe(0);

    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET()).status).toBe(401);
  });
});

describe("anúncio em HTML (Feature-039)", () => {
  const HTML = '<div style="color:#fff;background:#0f2a5a">Oferta</div>';

  it("o /flow recebe só o documento isolado com CSP; o HTML cru e o autor não vazam", async () => {
    const t = await organizacao("html");
    const u = await pessoa(t);
    await anuncio("html", {
      bodyHtml: HTML,
      format: "CORNER",
      priority: 100,
    });
    como(u);
    const json = (await (await GET()).json()) as {
      items: { frameHtml: string | null }[];
    };
    const frame = json.items.find((i) => i.frameHtml)?.frameHtml ?? "";
    expect(frame).toContain("Content-Security-Policy");
    expect(frame).toContain("Oferta");
    expect(JSON.stringify(json)).not.toContain("bodyHtml");
  });

  it("criar, editar e voltar ao texto pelo repositório; HTML perigoso é recusado", async () => {
    const created = await createAnnouncement(prisma, "admin-teste", {
      kind: "PROMO",
      format: "STRIP",
      status: "DRAFT",
      title: `${RUN} html-crud`,
      body: "Texto",
      bodyHtml: HTML,
      placements: [],
      packages: [],
      products: [],
      priority: 0,
    });
    announcementIds.push(created.id);
    expect(created.bodyHtml).toBe(HTML);
    expect(created.frameHtml).toContain("Oferta");

    await expect(
      updateAnnouncement(prisma, "admin-teste", created.id, {
        bodyHtml: "<script>alert(1)</script>",
      }),
    ).rejects.toThrow();
    const unchanged = (await listAnnouncements(prisma)).find(
      (x) => x.id === created.id,
    );
    expect(unchanged?.bodyHtml).toBe(HTML);

    const back = await updateAnnouncement(prisma, "admin-teste", created.id, {
      bodyHtml: null,
    });
    expect(back.bodyHtml).toBeNull();
    expect(back.frameHtml).toBeNull();
  });
});

describe("central de novidades no /flow (020.5)", () => {
  async function novidades(userId: string) {
    como(userId);
    const res = await NEWS();
    const body = await res.json();
    return {
      status: res.status,
      items: (body.items ?? []) as { id: string; read: boolean }[],
      unread: body.unread as number,
    };
  }
  async function marcarLidas(userId: string) {
    como(userId);
    const res = await MARK_READ();
    return { status: res.status, json: await res.json() };
  }

  it("lista só novidades do plano da organização, e promoção nunca vira novidade", async () => {
    const basic = await organizacao("news-basic");
    const plus = await organizacao("news-plus", "plus");
    const uBasic = await pessoa(basic);
    const uPlus = await pessoa(plus);
    const todas = await anuncio("news-todas", { kind: "NEWS" });
    const soPlus = await anuncio("news-plus", {
      kind: "NEWS",
      packages: ["plus"],
    });
    const promo = await anuncio("news-promo", {
      kind: "PROMO",
      format: "MODAL",
    });

    const b = await novidades(uBasic);
    expect(b.items.map((i) => i.id)).toContain(todas);
    expect(b.items.map((i) => i.id)).not.toContain(soPlus);
    expect(b.items.map((i) => i.id)).not.toContain(promo);
    const p = await novidades(uPlus);
    expect(p.items.map((i) => i.id)).toEqual(
      expect.arrayContaining([todas, soPlus]),
    );
  });

  it("leitura é por usuário, idempotente e não afeta outro usuário nem outra organização", async () => {
    const a = await organizacao("news-a");
    const b = await organizacao("news-b");
    const ana = await pessoa(a);
    const beto = await pessoa(a);
    const carla = await pessoa(b);
    const id = await anuncio("news-lida", { kind: "NEWS" });

    expect((await novidades(ana)).items.find((i) => i.id === id)?.read).toBe(
      false,
    );
    const antes = (await novidades(ana)).unread;
    expect(antes).toBeGreaterThanOrEqual(1);

    const primeira = await marcarLidas(ana);
    expect(primeira.status).toBe(200);
    expect(primeira.json.marked).toBeGreaterThanOrEqual(1);
    const segunda = await marcarLidas(ana);
    expect(segunda.json.marked).toBe(0); // idempotente
    expect(
      await prisma.saasAnnouncementDismissal.count({
        where: { announcementId: id, userId: ana },
      }),
    ).toBe(1);

    const depois = await novidades(ana);
    expect(depois.items.find((i) => i.id === id)?.read).toBe(true);
    expect(depois.unread).toBe(0);
    expect((await novidades(beto)).items.find((i) => i.id === id)?.read).toBe(
      false,
    );
    expect((await novidades(carla)).items.find((i) => i.id === id)?.read).toBe(
      false,
    );
  });

  it("a resposta não vaza segmentação nem autor; agência 403 e anônimo 401", async () => {
    const t = await organizacao("news-dto");
    const u = await pessoa(t);
    await anuncio("news-dto", {
      kind: "NEWS",
      packages: ["free"],
      createdById: "autor-interno",
      priority: 77,
    });
    como(u);
    const body = JSON.stringify(await (await NEWS()).json());
    expect(body).not.toMatch(
      /packages|products|createdById|autor-interno|priority|tenantId|deletedAt|status/,
    );

    const master = await pessoa(null, true);
    como(master);
    expect((await NEWS()).status).toBe(403);
    expect((await MARK_READ()).status).toBe(403);
    expect(
      await prisma.saasAnnouncementDismissal.count({
        where: { userId: master },
      }),
    ).toBe(0);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await NEWS()).status).toBe(401);
  });
});

describe("ponte do Legispro (Bug-033)", () => {
  const SECRET = "segredo-de-teste-da-ponte-legispro-0123456789";

  async function orgIdDe(tenantId: string) {
    const org = await prisma.saasOrganization.findUniqueOrThrow({
      where: { tenantId },
      select: { id: true },
    });
    return org.id;
  }

  function chamar(slug: string | null, secret: string | null) {
    const url = new URL("http://localhost/api/platform/legispro/comunicacao");
    if (slug) url.searchParams.set("tenantSlug", slug);
    const headers = new Headers();
    if (secret) headers.set("x-platform-secret", secret);
    return LEGISPRO_COMUNICACAO(new NextRequest(url, { headers }));
  }

  it("anúncio só do Legispro chega pelo plano DO LEGISPRO; o /flow não muda", async () => {
    // Flow no Basic, Legispro no Plus: o pacote certo é o do produto pedido.
    const t = await organizacao("legis");
    const orgId = await orgIdDe(t);
    paidByOrgProduct.set(`${orgId}:erp_juridico`, "plus");
    const u = await pessoa(t);

    const soLegisPlus = await anuncio("legis-plus", {
      products: ["erp_juridico"],
      packages: ["plus"],
      format: "CORNER",
      priority: 40,
    });
    const soFlow = await anuncio("so-flow", {
      products: ["leadforge_flow"],
      packages: ["plus"],
      format: "CORNER",
      priority: 41,
    });
    const legisBasic = await anuncio("legis-basic", {
      products: ["erp_juridico"],
      packages: ["free"],
      format: "STRIP",
    });
    const baixa = await anuncio("legis-baixa", {
      products: ["erp_juridico"],
      format: "MODAL",
      priority: 70,
    });
    const alta = await anuncio("legis-alta", {
      products: ["erp_juridico"],
      format: "MODAL",
      priority: 71,
    });
    const novidade = await anuncio("legis-novidade", {
      kind: "NEWS",
      products: ["erp_juridico"],
    });

    const out = await listBridgeCommunications(prisma, {
      organizationId: orgId,
      productKey: "erp_juridico",
    });
    const recebidos = out.announcements.map((a) => a.id);
    expect(recebidos).toContain(soLegisPlus);
    expect(recebidos).not.toContain(soFlow);
    expect(recebidos).not.toContain(legisBasic);
    expect(recebidos).not.toContain(novidade);
    // Mesma ordem do /flow: por formato e, dentro dele, maior prioridade antes.
    expect(recebidos.indexOf(alta)).toBeLessThan(recebidos.indexOf(baixa));
    expect(recebidos.indexOf(soLegisPlus)).toBeLessThan(
      recebidos.indexOf(alta),
    );
    expect(out.news.map((n) => n.id)).toContain(novidade);
    expect(JSON.stringify(out)).not.toMatch(
      /packages|products|createdById|priority|tenantId|deletedAt|"read"/,
    );

    // O /flow da mesma organização segue com o produto e o pacote do Flow.
    const noFlow = ids((await ver(u)).items);
    expect(noFlow).not.toContain(soLegisPlus);
    expect(noFlow).not.toContain(alta);
  });

  it("rota de máquina: sem segredo 401; slug inválido ou sem Legispro 404", async () => {
    vi.stubEnv("LEGISPRO_PLATFORM_SECRET", SECRET);
    try {
      const t = await organizacao("sem-legis");
      const slug = `org-${await orgIdDe(t)}`;
      expect((await chamar(slug, null)).status).toBe(401);
      expect((await chamar(slug, "errado")).status).toBe(401);
      expect((await chamar("nao-e-slug", SECRET)).status).toBe(404);
      // Organização existe, mas não tem o Legispro: não recebe nada.
      expect((await chamar(slug, SECRET)).status).toBe(404);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("anúncios com imagem, posições, cupom e métricas (Feature-038.4)", () => {
  // PNG mínimo válido (assinatura + IHDR) e um SVG que NUNCA pode ser aceito.
  const PNG = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48,
    0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
  ]);
  const SVG = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const uploadDir = path.join(os.tmpdir(), `${RUN}-uploads`);
  const previousUploadDir = process.env.UPLOAD_DIR;
  const couponCodes: string[] = [];

  beforeAll(() => {
    process.env.UPLOAD_DIR = uploadDir;
  });
  afterAll(async () => {
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    await fsp.rm(uploadDir, { recursive: true, force: true });
    await prisma.saasCoupon.deleteMany({
      where: { code: { in: couponCodes } },
    });
  });

  const png = () => new File([PNG], "qualquer.jpg", { type: "image/jpeg" });
  const publicReq = (
    url: string,
    init?: ConstructorParameters<typeof NextRequest>[1],
  ) => new NextRequest(`http://localhost${url}`, init);

  it("a lista pública entrega só o que está no ar, na posição e sem segmentação; sem vazar dado interno", async () => {
    const noAr = await anuncio("pub-ok", {
      products: ["erp_juridico"],
      placements: ["LANDING"],
      priority: 50,
      createdById: "autor-interno",
      couponCode: "BF2026",
    });
    await anuncio("pub-rascunho", { placements: ["LANDING"], status: "DRAFT" });
    await anuncio("pub-so-painel", { products: ["erp_juridico"] });
    await anuncio("pub-segmentado", {
      placements: ["LANDING"],
      packages: ["plus"],
    });
    const apagado = await anuncio("pub-apagado", {
      placements: ["LANDING"],
      deletedAt: new Date(),
    });

    const res = await PUBLIC_LIST(
      publicReq("/api/public/saas/anuncios/erp_juridico?posicao=LANDING"),
      { params: Promise.resolve({ produto: "erp_juridico" }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string }[] };
    const ids = body.items.map((i) => i.id);
    expect(ids).toContain(noAr);
    expect(ids).not.toContain(apagado);
    expect(
      body.items
        .filter((i) => i.id.length > 0)
        .every((i) => !("packages" in i)),
    ).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(
      /createdById|autor-interno|packages|products|priority|startsAt|endsAt|tenantId|deletedAt|status|bodyHtml/,
    );
    // posição ou produto fora da lista fechada: 404, nunca lista vazia "inocente".
    for (const [produto, posicao] of [
      ["erp_juridico", "DASHBOARD"],
      ["erp_juridico", "x"],
      ["outro_produto", "LANDING"],
    ]) {
      const bad = await PUBLIC_LIST(
        publicReq(`/api/public/saas/anuncios/${produto}?posicao=${posicao}`),
        { params: Promise.resolve({ produto }) },
      );
      expect(bad.status).toBe(404);
    }
  });

  it("o painel do cliente não recebe anúncio marcado só para a landing", async () => {
    const t = await organizacao("so-landing");
    const u = await pessoa(t);
    const so = await anuncio("so-landing", {
      placements: ["LANDING"],
      priority: 900,
      format: "MODAL",
    });
    const painel = await anuncio("painel-e-landing", {
      placements: ["DASHBOARD", "LANDING"],
      priority: 800,
      format: "CORNER",
    });
    const { items } = await ver(u);
    const ids = items.map((i) => i.id);
    expect(ids).not.toContain(so);
    expect(ids).toContain(painel);
  });

  it("imagem: só raster pelos bytes, tamanho limitado, rascunho não vaza e a rota pública serve com nosniff", async () => {
    const id = await anuncio("img", {
      placements: ["LANDING"],
      status: "DRAFT",
    });
    // SVG com extensão e tipo de imagem: recusado pelos bytes.
    await expect(
      setAnnouncementImage(
        prisma,
        "admin",
        id,
        new File([SVG], "a.png", { type: "image/png" }),
      ),
    ).rejects.toThrow(/PNG, JPG ou WebP/);
    await expect(
      setAnnouncementImage(
        prisma,
        "admin",
        id,
        new File([new Uint8Array(3 * 1024 * 1024)], "a.png"),
      ),
    ).rejects.toThrow(/muito grande/);

    const saved = await setAnnouncementImage(prisma, "admin", id, png());
    expect(saved.imageUrl).toBe(`/api/public/saas/anuncio-imagem/${id}`);
    const row = await prisma.saasAnnouncement.findUniqueOrThrow({
      where: { id },
    });
    // A extensão gravada é a do formato REAL (png), não a do nome enviado.
    expect(row.imagePath).toMatch(/\.png$/);

    // Rascunho: a imagem não vaza.
    expect(await getPublicAnnouncementImage(prisma, id)).toBeNull();
    const draftRes = await PUBLIC_IMAGE(
      publicReq(`/api/public/saas/anuncio-imagem/${id}`),
      {
        params: Promise.resolve({ id }),
      },
    );
    expect(draftRes.status).toBe(404);

    await prisma.saasAnnouncement.update({
      where: { id },
      data: { status: "ACTIVE" },
    });
    const res = await PUBLIC_IMAGE(
      publicReq(`/api/public/saas/anuncio-imagem/${id}`),
      {
        params: Promise.resolve({ id }),
      },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);

    // Remover apaga o arquivo e a imagem some.
    const stored = path.join(uploadDir, row.imagePath!);
    await expect(fsp.stat(stored)).resolves.toBeTruthy();
    await clearAnnouncementImage(prisma, "admin", id);
    await expect(fsp.stat(stored)).rejects.toThrow();
    expect(await getPublicAnnouncementImage(prisma, id)).toBeNull();
  });

  it("métricas: conta impressão e clique por dia, sem dado pessoal; fora do ar não conta", async () => {
    const id = await anuncio("metrica", { placements: ["LANDING"] });
    const rascunho = await anuncio("metrica-rascunho", { status: "DRAFT" });
    const evento = (anuncio: string, type: string) =>
      PUBLIC_EVENT(
        publicReq(`/api/public/saas/anuncio-evento/${anuncio}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type }),
        }),
        { params: Promise.resolve({ id: anuncio }) },
      );
    for (let i = 0; i < 4; i++)
      expect((await evento(id, "impression")).status).toBe(204);
    expect((await evento(id, "click")).status).toBe(204);
    // Anúncio fora do ar: mesma resposta (não revela o que existe), sem contar.
    expect((await evento(rascunho, "impression")).status).toBe(204);
    expect((await evento(id, "bobagem")).status).toBe(400);

    const rows = await announcementStats(prisma);
    const mine = rows.find((r) => r.id === id)!;
    expect(mine).toMatchObject({ impressions: 4, clicks: 1, ctr: 0.25 });
    // O rascunho aparece na lista do admin, mas sem nenhum movimento.
    expect(rows.find((r) => r.id === rascunho)).toMatchObject({
      impressions: 0,
      clicks: 0,
    });
  });

  it("o cupom promovido precisa existir; o DTO do cliente e o público levam o código", async () => {
    const code = `T${RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8)}`.toUpperCase();
    await expect(
      createAnnouncement(prisma, "admin", {
        kind: "PROMO",
        format: "STRIP",
        status: "ACTIVE",
        title: `${RUN} cupom-x`,
        body: "Texto",
        placements: ["LANDING"],
        couponCode: code,
        packages: [],
        products: [],
        priority: 0,
      }),
    ).rejects.toThrow(/cupom inexistente/);
    await prisma.saasCoupon.create({
      data: {
        code,
        discountType: "PERCENT",
        discountValue: 10,
        durationCycles: 1,
        packages: [],
        products: [],
      },
    });
    couponCodes.push(code);
    const created = await createAnnouncement(prisma, "admin", {
      kind: "PROMO",
      format: "STRIP",
      status: "ACTIVE",
      title: `${RUN} cupom-ok`,
      body: "Texto",
      placements: ["LANDING"],
      couponCode: code,
      packages: [],
      products: ["erp_juridico"],
      priority: 5,
    });
    announcementIds.push(created.id);
    expect(created).toMatchObject({
      couponCode: code,
      placements: ["LANDING"],
    });
    const pub = await listPublicAnnouncements(prisma, {
      productKey: "erp_juridico",
      position: "LANDING",
    });
    expect(pub.find((p) => p.id === created.id)?.couponCode).toBe(code);
    // Trocar o link do cupom por um que não existe é recusado e nada muda.
    await expect(
      updateAnnouncement(prisma, "admin", created.id, {
        couponCode: "NAOEXISTE9",
      }),
    ).rejects.toThrow(/cupom inexistente/);
    const back = await updateAnnouncement(prisma, "admin", created.id, {
      couponCode: null,
    });
    expect(back.couponCode).toBeNull();
  });
});

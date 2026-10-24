/**
 * Rotas de modelos de projeto (Fase C2.2) contra Postgres real: só admin,
 * corpo estrito, escopo tenant+espaço. Só a sessão e o espaço são simulados.
 *
 * Como rodar localmente:
 *   npm run test -- templates/route.integration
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

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c22-template-routes"),
}));
// `requireTenantAdmin` lê o cookie de tenant-alvo do Master.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { GET as list, POST as create } from "./route";
import { DELETE as remove, PUT as update } from "./[id]/route";

const TENANT = "c22-template-routes";
const SPACE: SpaceId = "myfamily";
const ADMIN = { id: "tpl-routes-admin", role: "admin" };
const COLAB = { id: "tpl-routes-colab", role: "colaborador", spaces: [SPACE] };
const templateIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const url = "http://localhost/api/painel/planejamentos/templates";

function body(overrides: Record<string, unknown> = {}) {
  return {
    name: `Modelo ${randomUUID()}`,
    active: true,
    isDefault: false,
    tasks: [
      {
        stageCode: "DEVELOPMENT",
        title: "Criar integração",
        estimatedMinutes: 480,
        requiredForStageCompletion: true,
      },
    ],
    ...overrides,
  };
}

const post = (payload: unknown) =>
  create(
    new NextRequest(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );

const put = (id: string, payload: unknown) =>
  update(
    new NextRequest(`${url}/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ id }) },
  );

beforeAll(async () => {
  // Configuração agora exige o DONO da conta — não basta ser admin.
  await prisma.tenant.upsert({
    where: { id: TENANT },
    create: { id: TENANT, slug: TENANT, name: TENANT },
    update: {},
  });
  await prisma.user.upsert({
    where: { id: ADMIN.id },
    create: {
      id: ADMIN.id,
      email: `${ADMIN.id}@exemplo.test`,
      password: "x",
      name: "Admin dono",
      role: "admin",
    },
    update: { active: true },
  });
  await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId: TENANT, userId: ADMIN.id } },
    create: { tenantId: TENANT, userId: ADMIN.id, role: "owner", active: true },
    update: { role: "owner", active: true },
  });
});

afterAll(async () => {
  await prisma.tenantMembership.deleteMany({ where: { userId: ADMIN.id } });
  await prisma.user.deleteMany({ where: { id: ADMIN.id } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  sessao(ADMIN);
});

afterEach(async () => {
  const ids = templateIds.splice(0);
  if (ids.length) {
    await prisma.projectTemplateTask.deleteMany({
      where: { templateId: { in: ids } },
    });
    await prisma.projectTemplate.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("rotas de modelos de projeto", () => {
  it("colaborador não lista, não cria, não edita e não remove", async () => {
    sessao(ADMIN);
    const criado = await post(body());
    const { template } = await criado.json();
    templateIds.push(template.id);

    sessao(COLAB);
    expect((await list(new NextRequest(url))).status).toBe(403);
    expect((await post(body())).status).toBe(403);
    expect((await put(template.id, body())).status).toBe(403);
    expect(
      (
        await remove(new NextRequest(`${url}/${template.id}`), {
          params: Promise.resolve({ id: template.id }),
        })
      ).status,
    ).toBe(403);
  });

  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await list(new NextRequest(url))).status).toBe(401);
    expect((await post(body())).status).toBe(401);
  });

  it("corpo inválido ou com campo extra: 400", async () => {
    sessao(ADMIN);
    expect((await post(body({ name: "x" }))).status).toBe(400);
    expect((await post(body({ tenantId: "outro" }))).status).toBe(400);
    expect(
      (await post(body({ tasks: [{ stageCode: "NAO_EXISTE", title: "x" }] })))
        .status,
    ).toBe(400);
    expect(
      (
        await post(
          body({
            tasks: [
              {
                stageCode: "DEVELOPMENT",
                title: "ok",
                estimatedMinutes: -1,
                requiredForStageCompletion: true,
              },
            ],
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("admin cria, lista e edita dentro do espaço", async () => {
    sessao(ADMIN);
    const res = await post(body({ isDefault: true }));
    expect(res.status).toBe(201);
    const { template } = await res.json();
    templateIds.push(template.id);
    expect(template).toMatchObject({ isDefault: true, taskCount: 1 });

    const listed = await (await list(new NextRequest(url))).json();
    expect(
      listed.templates.some((t: { id: string }) => t.id === template.id),
    ).toBe(true);

    const edited = await put(
      template.id,
      body({ name: "Renomeado", tasks: [] }),
    );
    expect(edited.status).toBe(200);
    expect((await edited.json()).template).toMatchObject({
      name: "Renomeado",
      taskCount: 0,
    });
  });

  it("a tabela de tempos por complexidade vai e volta inteira", async () => {
    sessao(ADMIN);
    const res = await post(
      body({
        complexity: "MEDIUM",
        tasks: [
          {
            stageCode: "DEVELOPMENT",
            title: "Criar integração",
            estimatedMinutes: 480,
            simpleEstimatedMinutes: 480,
            mediumEstimatedMinutes: 960,
            highEstimatedMinutes: 1920,
            requiredForStageCompletion: true,
          },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const { template } = await res.json();
    templateIds.push(template.id);
    expect(template.complexity).toBe("MEDIUM");
    expect(template.tasks[0]).toMatchObject({
      simpleEstimatedMinutes: 480,
      mediumEstimatedMinutes: 960,
      highEstimatedMinutes: 1920,
      veryHighEstimatedMinutes: null,
    });

    // A listagem entrega o teto configurado junto: a tela não adivinha limite.
    const listed = await (await list(new NextRequest(url))).json();
    expect(listed.taskEstimateMaxMinutes).toBeGreaterThan(0);
  });

  it("item sem tempo nenhum, tempo fracionado ou acima do teto: 400", async () => {
    sessao(ADMIN);
    const item = (extra: Record<string, unknown>) => ({
      stageCode: "DEVELOPMENT",
      title: "Criar integração",
      estimatedMinutes: 0,
      requiredForStageCompletion: true,
      ...extra,
    });
    // Nem padrão, nem complexidade: não há sugestão possível.
    expect((await post(body({ tasks: [item({})] }))).status).toBe(400);
    expect(
      (await post(body({ tasks: [item({ simpleEstimatedMinutes: 90.5 })] })))
        .status,
    ).toBe(400);
    const { taskEstimateMaxMinutes } = await (
      await list(new NextRequest(url))
    ).json();
    expect(
      (
        await post(
          body({
            tasks: [item({ highEstimatedMinutes: taskEstimateMaxMinutes + 1 })],
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("modelo de outro espaço: 404 na edição", async () => {
    const alheio = await prisma.projectTemplate.create({
      data: { tenantId: TENANT, space: "marketing", name: "Alheio" },
    });
    templateIds.push(alheio.id);
    sessao(ADMIN);
    expect((await put(alheio.id, body())).status).toBe(404);
  });
});

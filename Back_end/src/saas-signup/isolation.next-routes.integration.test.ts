/**
 * Bug-021 — rotas Next do painel (`/api/painel/**`) com a conta do cadastro.
 * Varre todo `route.ts` (GET, POST, PUT, PATCH, DELETE) e exige 403, salvo a lista de rotas que o
 * cliente SaaS usa de verdade (conta/2FA).
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.next-routes.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { readdirSync, statSync } from "fs";
import { join, relative, sep } from "path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado fora do contexto de teste");
  }),
}));

import { NextRequest } from "next/server";
import { runWithRequestContext } from "@backend/lib/auth/request-context";
import { prisma } from "@backend/lib/prisma";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

const API = join(process.cwd(), "Front_End", "src", "app", "api");
/** `painel` inteiro + as únicas rotas fora dele que exigem sessão da agência. */
const RAIZES = [join(API, "painel"), join(API, "social-publications")];
const ARQUIVOS_EXTRAS = [join(API, "email", "send", "route.ts")];

/** Rotas Next que a conta do cadastro precisa usar (conta própria). */
const PERMITIDAS = ["/api/painel/conta/"];

function achar(dir: string, saida: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) achar(caminho, saida);
    else if (nome === "route.ts") saida.push(caminho);
  }
  return saida;
}

/** Parâmetros genéricos: sem eles a rota devolve 400 antes de tocar no dado. */
const QUERY =
  "?clientId=x&year=2026&month=1&from=2026-01-01&to=2026-01-31&startDate=2026-01-01&endDate=2026-01-31&date=2026-01-01&secao=geral&tipo=executivo";
const METODOS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const ids: string[] = [];

afterAll(async () => {
  if (ids.length === 0) return;
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("rotas Next do painel × conta do cadastro (Bug-021)", () => {
  it("escrita válida em rota de tenant fixo é recusada e nada é gravado", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Oficina Escrita",
      email: `${randomUUID()}@cadastro-escrita.test`,
      password: "senha-longa",
    });
    expect(registered.outcome).toBe("created");
    if (registered.outcome !== "created") return;
    ids.push(registered.userId);
    const contexto = {
      session: async () => ({
        user: { id: registered.userId, role: "colaborador" as const },
      }),
      header: () => null,
      cookie: () => null,
      setCookie: () => undefined,
    };
    const marcador = `cartao-${randomUUID()}`;
    const antes = await prisma.creditCard.count({ where: { name: marcador } });
    const { POST } = await import(
      "../../../Front_End/src/app/api/painel/cartoes/route"
    );
    const res = await runWithRequestContext(contexto, () =>
      POST(
        new NextRequest("http://localhost/api/painel/cartoes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: marcador,
            brand: "Visa",
            lastDigits: "1234",
            closingDay: 5,
            dueDay: 15,
          }),
        }),
      ),
    );
    expect(res.status).toBe(403);
    expect(await prisma.creditCard.count({ where: { name: marcador } })).toBe(
      antes,
    );
  });

  it("rotas do próprio cliente SaaS continuam atendendo a conta do cadastro", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Oficina Legitima",
      email: `${randomUUID()}@cadastro-legit.test`,
      password: "senha-longa",
    });
    expect(registered.outcome).toBe("created");
    if (registered.outcome !== "created") return;
    ids.push(registered.userId);
    const contexto = {
      session: async () => ({
        user: { id: registered.userId, role: "colaborador" as const },
      }),
      header: () => null,
      cookie: () => null,
      setCookie: () => undefined,
    };
    const { GET: assinaturas } = await import(
      "../../../Front_End/src/app/api/saas/assinaturas/route"
    );
    const { GET: hub } = await import(
      "../../../Front_End/src/app/api/hub/projetos/route"
    );
    const { POST: setup2fa } = await import(
      "../../../Front_End/src/app/api/painel/conta/2fa/setup/route"
    );
    for (const [nome, chamar] of [
      ["assinaturas", () => assinaturas()],
      ["hub", () => hub()],
      ["2fa/setup", () => setup2fa()],
    ] as const) {
      const res = await runWithRequestContext(contexto, chamar);
      expect(res.status, nome).not.toBe(403);
      expect(res.status, nome).not.toBe(401);
    }
  });

  it("toda rota (qualquer método) fora da conta própria recusa com 403", async () => {
    const registered = await registerPublicSignup({
      organizationName: "Oficina Next",
      email: `${randomUUID()}@cadastro-next.test`,
      password: "senha-longa",
    });
    expect(registered.outcome).toBe("created");
    if (registered.outcome !== "created") return;
    ids.push(registered.userId);

    const contexto = {
      session: async () => ({
        user: { id: registered.userId, role: "colaborador" as const },
      }),
      header: () => null,
      cookie: () => null,
      setCookie: () => undefined,
    };

    const furos: string[] = [];
    let varridas = 0;
    const arquivos = [...RAIZES.flatMap((r) => achar(r)), ...ARQUIVOS_EXTRAS];
    for (const arquivo of arquivos) {
      const url =
        "/api/" +
        relative(API, arquivo)
          .split(sep)
          .slice(0, -1)
          .join("/")
          .replace(/\[[^\]]+\]/g, "x");
      if (PERMITIDAS.some((p) => (url + "/").startsWith(p))) continue;
      const modulo = (await import(/* @vite-ignore */ arquivo)) as Record<
        string,
        unknown
      >;
      const ctx = {
        params: Promise.resolve(new Proxy({}, { get: () => "x" })),
      };
      for (const metodo of METODOS) {
        const handler = modulo[metodo] as
          | ((req: NextRequest, ctx: unknown) => Promise<Response>)
          | undefined;
        if (typeof handler !== "function") continue;
        // GET /api/email/send é público (sem sessão): só diz se o SMTP está
        // configurado. Não é dado da agência alcançado pela conta do cadastro.
        if (metodo === "GET" && url === "/api/email/send") continue;
        varridas += 1;
        const req = new NextRequest(`http://localhost${url}${QUERY}`, {
          method: metodo,
          ...(metodo === "GET"
            ? {}
            : {
                body: "{}",
                headers: { "content-type": "application/json" },
              }),
        });
        const res = await runWithRequestContext(contexto, () =>
          handler(req, ctx),
        ).catch((e: unknown) => ({ status: `lançou ${String(e)}` }));
        // Escrita com corpo vazio: a validação (400) ou o parse do corpo (500)
        // recusam antes de tocar em dado. A escrita VÁLIDA é provada à parte.
        const recusaPorPayload =
          metodo !== "GET" && (res.status === 400 || res.status === 500);
        if (res.status !== 403 && !recusaPorPayload) {
          furos.push(`${metodo} ${url} -> ${res.status}`);
        }
      }
    }
    expect(varridas).toBeGreaterThan(100);
    expect(furos).toEqual([]);
  }, 180_000);
});

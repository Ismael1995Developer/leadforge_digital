import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

// Com contexto ativo, NextAuth e next/headers não podem ser tocados: os mocks
// abaixo lançam se forem chamados nesse caminho.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
// O guard da agência continua real; só o classificador (que lê o banco) é
// simulado. Esta suíte unitária precisa rodar sem banco e antes das migrations
// do CI.
vi.mock("@backend/lib/tenant/actor-tenancy", () => ({
  resolveActorTenancy: vi.fn(),
}));

import { auth } from "@/auth";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import { cookies, headers } from "next/headers";
import {
  readRequestCookie,
  readRequestHeader,
  runWithRequestContext,
  writeRequestCookie,
  type RequestContextSource,
  type RequestSessionUser,
} from "./request-context";
import { getRequestPrincipal } from "./request-principal";
import { getActiveSpaceId, getAllowedSpaceIds } from "../spaces/server";
import { SPACE_COOKIE } from "../spaces/config";
import { DEVICE_COOKIE, ensureDeviceId } from "../monitoramento/device";

function contexto(
  user: RequestSessionUser | null,
  extra: {
    headers?: Record<string, string>;
    cookies?: Record<string, string>;
  } = {},
): RequestContextSource & {
  setCookie: Mock<RequestContextSource["setCookie"]>;
} {
  return {
    session: async () => (user ? { user } : null),
    header: (n) => extra.headers?.[n.toLowerCase()] ?? null,
    cookie: (n) => extra.cookies?.[n] ?? null,
    setCookie: vi.fn(),
  };
}

const proibido = (nome: string) => () => {
  throw new Error(`${nome} não pode ser consultado com contexto ativo`);
};

beforeEach(() => {
  vi.mocked(resolveActorTenancy).mockReset().mockResolvedValue({
    kind: "agency",
    tenantId: "leadforge",
    basis: "agency_membership",
  });
  vi.mocked(auth)
    .mockReset()
    .mockImplementation(proibido("auth()") as never);
  vi.mocked(headers)
    .mockReset()
    .mockImplementation(proibido("headers()") as never);
  vi.mocked(cookies)
    .mockReset()
    .mockImplementation(proibido("cookies()") as never);
});

describe("com contexto ativo (backend NestJS)", () => {
  it("a sessão vem do contexto e o NextAuth não é consultado", async () => {
    const user = { id: "u1", role: "admin", tenantId: "t1", spaces: [] };
    const principal = await runWithRequestContext(contexto(user), () =>
      getRequestPrincipal(),
    );
    expect(principal).toMatchObject({
      id: "u1",
      tenantId: "t1",
      via: "session",
    });
    expect(auth).not.toHaveBeenCalled();
  });

  it("header e cookie vêm do contexto, nunca do Next", async () => {
    const ctx = contexto(null, {
      headers: { "x-leadforge-space": "solar" },
      cookies: { [SPACE_COOKIE]: "marketing" },
    });
    const [h, c] = await runWithRequestContext(ctx, () =>
      Promise.all([
        readRequestHeader("X-LeadForge-Space"),
        readRequestCookie(SPACE_COOKIE),
      ]),
    );
    expect(h).toBe("solar");
    expect(c).toBe("marketing");
    expect(headers).not.toHaveBeenCalled();
    expect(cookies).not.toHaveBeenCalled();
  });

  it("espaço: o cookie só vale se for permitido — mesma regra do Next", async () => {
    const colaborador = { id: "u2", role: "collaborator", spaces: ["solar"] };
    const permitido = await runWithRequestContext(
      contexto(colaborador, { cookies: { [SPACE_COOKIE]: "solar" } }),
      () => getActiveSpaceId(),
    );
    const forcado = await runWithRequestContext(
      contexto(colaborador, { cookies: { [SPACE_COOKIE]: "marketing" } }),
      () => getActiveSpaceId(),
    );
    expect(permitido).toBe("solar");
    // forçar outro espaço pelo cookie não funciona: cai no primeiro permitido
    expect(forcado).toBe("solar");
    expect(
      await runWithRequestContext(contexto(colaborador), () =>
        getAllowedSpaceIds(),
      ),
    ).toEqual(["solar"]);
  });

  it("duas requisições simultâneas não enxergam a sessão uma da outra", async () => {
    const pausa = () => new Promise((r) => setTimeout(r, 5));
    const requisicao = (id: string, espaco: string) =>
      runWithRequestContext(
        contexto(
          { id, role: "collaborator", spaces: [espaco] },
          { cookies: { [SPACE_COOKIE]: espaco } },
        ),
        async () => {
          await pausa(); // intercala as duas no mesmo event loop
          const p = await getRequestPrincipal();
          await pausa();
          return { id: p?.id, espaco: await getActiveSpaceId() };
        },
      );
    const resultados = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        requisicao(`u${i}`, i % 2 ? "solar" : "marketing"),
      ),
    );
    resultados.forEach((r, i) => {
      expect(r).toEqual({ id: `u${i}`, espaco: i % 2 ? "solar" : "marketing" });
      expect(resolveActorTenancy).toHaveBeenCalledWith(
        expect.objectContaining({ id: `u${i}` }),
      );
    });
  });

  it.each([getActiveSpaceId, getAllowedSpaceIds])(
    "%s propaga a falha do classificador sem liberar espaço",
    async (resolver) => {
      const erro = new Error("Falha de leitura do classificador");
      vi.mocked(resolveActorTenancy).mockRejectedValueOnce(erro);
      const user = { id: "u1", role: "admin", spaces: ["solar"] };
      await expect(
        runWithRequestContext(contexto(user), () => resolver()),
      ).rejects.toBe(erro);
    },
  );

  it("sem sessão e sem chave: ninguém (nunca um usuário padrão)", async () => {
    const principal = await runWithRequestContext(contexto(null), () =>
      getRequestPrincipal(),
    );
    expect(principal).toBeNull();
  });

  it("cookie gravado vai para o contexto com as mesmas opções", async () => {
    const ctx = contexto(null);
    const id = await runWithRequestContext(ctx, () => ensureDeviceId());
    expect(ctx.setCookie).toHaveBeenCalledWith(
      DEVICE_COOKIE,
      id,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }),
    );
  });
});

describe("sem contexto (app Next de hoje): comportamento inalterado", () => {
  it("a sessão vem do NextAuth e cookie/header do next/headers", async () => {
    vi.mocked(auth)
      .mockReset()
      .mockResolvedValue({
        user: { id: "u9", role: "admin", tenantId: "t9" },
      } as never);
    vi.mocked(cookies)
      .mockReset()
      .mockResolvedValue({
        get: (n: string) =>
          n === SPACE_COOKIE ? { value: "solar" } : undefined,
      } as never);
    vi.mocked(headers)
      .mockReset()
      .mockResolvedValue({
        get: () => "valor",
      } as never);

    expect(await getRequestPrincipal()).toMatchObject({
      id: "u9",
      via: "session",
    });
    expect(await readRequestCookie(SPACE_COOKIE)).toBe("solar");
    expect(await readRequestHeader("x-qualquer")).toBe("valor");
    expect(auth).toHaveBeenCalled();
  });

  it("fora de uma requisição, header ausente vira null (como antes)", async () => {
    vi.mocked(headers)
      .mockReset()
      .mockRejectedValue(new Error("fora de request"));
    expect(await readRequestHeader("authorization")).toBeNull();
  });

  it("cookie gravado vai para o jar do Next com as mesmas opções", async () => {
    const set = vi.fn();
    vi.mocked(cookies)
      .mockReset()
      .mockResolvedValue({ set } as never);
    const opcoes = { httpOnly: true, sameSite: "lax" as const, path: "/" };
    await writeRequestCookie("lf_teste", "v1", opcoes);
    expect(set).toHaveBeenCalledWith("lf_teste", "v1", opcoes);
  });
});

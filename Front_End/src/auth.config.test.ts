/**
 * Prazo da sessão no callback `jwt` de `auth.config.ts` — o mesmo que roda no
 * middleware e, por baixo do de `auth.ts`, no servidor. Sem banco: o arquivo
 * só importa TIPOS do NextAuth, então o callback é chamado direto.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JWT } from "next-auth/jwt";
import { authConfig } from "./auth.config";
import { SHORT_SESSION_MS } from "@backend/lib/monitoramento/revocation";
import { sessionUserFromToken } from "@backend/lib/auth/session-user";

const jwt = authConfig.callbacks!.jwt!;
type JwtParams = Parameters<typeof jwt>[0];

const LOGIN = new Date("2026-10-19T09:00:00.000Z");

/** Callback no instante do login: `user` é o que `authorize` devolveu. */
async function entrar(stayConnected?: boolean) {
  const user = {
    id: "u1",
    role: "member",
    spaces: ["marketing"],
    whatsappSpaces: [],
    tenantId: "leadforge",
    ...(stayConnected === undefined ? {} : { stayConnected }),
  };
  return jwt({ token: {}, user, account: null } as unknown as JwtParams);
}

/** Callback numa requisição posterior: só o token, sem `user`. */
async function depois(token: JWT, ms: number) {
  vi.setSystemTime(LOGIN.getTime() + ms);
  return jwt({ token, account: null } as unknown as JwtParams);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(LOGIN);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("auth.config jwt — 'Permanecer conectado'", () => {
  it("desmarcado: a sessão vale até o prazo curto e cai quando ele vence", async () => {
    const token = (await entrar(false)) as JWT;
    expect(token.sessionExpiresAt).toBe(LOGIN.getTime() + SHORT_SESSION_MS);

    expect(await depois(token, SHORT_SESSION_MS - 1_000)).toBe(token);
    expect(await depois(token, SHORT_SESSION_MS)).toBeNull();
  });

  it("marcado: sem prazo curto — segue valendo depois dele", async () => {
    const token = (await entrar(true)) as JWT;
    expect(token.sessionExpiresAt).toBeUndefined();
    expect(await depois(token, SHORT_SESSION_MS + 60 * 60 * 1000)).toBe(token);
  });

  it("login sem a informação mantém a sessão longa de antes da opção", async () => {
    const token = (await entrar()) as JWT;
    expect(token.sessionExpiresAt).toBeUndefined();
    expect(token.id).toBe("u1");
  });
});

describe("paridade da sessão: Next (auth.config) x backend NestJS", () => {
  // O backend NestJS monta `session.user` com `sessionUserFromToken`; o Next,
  // com este callback. Mudar um lado sem o outro faria os dois enxergarem
  // usuários diferentes para o MESMO cookie.
  it("os mesmos campos de identidade e escopo para o mesmo token", () => {
    const token = {
      id: "u1",
      name: "Pessoa",
      email: "p@x.test",
      role: "colaborador",
      spaces: ["solar"],
      whatsappSpaces: ["marketing"],
      tenantId: "t1",
    } as unknown as JWT;
    const sessao = authConfig.callbacks!.session!({
      session: { user: { name: "Pessoa", email: "p@x.test" }, expires: "" },
      token,
    } as never) as unknown as { user: Record<string, unknown> };
    const backend = sessionUserFromToken(token);
    for (const campo of [
      "id",
      "role",
      "spaces",
      "whatsappSpaces",
      "tenantId",
    ]) {
      expect(sessao.user[campo], campo).toEqual(
        (backend as Record<string, unknown>)[campo],
      );
    }
  });

  it("sem espaços no token, os dois lados dão lista vazia", () => {
    const token = { id: "u2", role: "admin" } as unknown as JWT;
    const sessao = authConfig.callbacks!.session!({
      session: { user: {}, expires: "" },
      token,
    } as never) as unknown as { user: Record<string, unknown> };
    expect(sessao.user.spaces).toEqual(sessionUserFromToken(token).spaces);
    expect(sessao.user.whatsappSpaces).toEqual([]);
  });
});

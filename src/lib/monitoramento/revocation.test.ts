import { describe, expect, it } from "vitest";
import {
  SHORT_SESSION_MS,
  shortSessionExpired,
  shortSessionExpiry,
  shouldRecheck,
  tokenRevoked,
} from "./revocation";

const MARCO = new Date("2026-09-16T12:00:00.000Z");
/** `iat` do JWT é em SEGUNDOS — errar a unidade aqui derrubaria todo mundo. */
const iat = (d: Date) => Math.floor(d.getTime() / 1000);

describe("tokenRevoked", () => {
  it("sem marco de revogação, token de usuário ativo vale", () => {
    expect(
      tokenRevoked({
        issuedAtSeconds: iat(MARCO),
        sessionsValidFrom: null,
        active: true,
      }),
    ).toBe(false);
  });

  it("token emitido ANTES do marco é recusado; o de depois continua valendo", () => {
    const antes = new Date(MARCO.getTime() - 1000);
    const depois = new Date(MARCO.getTime() + 1000);
    expect(
      tokenRevoked({
        issuedAtSeconds: iat(antes),
        sessionsValidFrom: MARCO,
        active: true,
      }),
    ).toBe(true);
    expect(
      tokenRevoked({
        issuedAtSeconds: iat(depois),
        sessionsValidFrom: MARCO,
        active: true,
      }),
    ).toBe(false);
  });

  it("usuário desativado cai, mesmo com token novo e sem marco", () => {
    expect(
      tokenRevoked({
        issuedAtSeconds: iat(new Date(MARCO.getTime() + 60_000)),
        sessionsValidFrom: null,
        active: false,
      }),
    ).toBe(true);
  });

  it("token sem iat, havendo marco, é recusado — no escuro, derruba", () => {
    expect(
      tokenRevoked({
        issuedAtSeconds: undefined,
        sessionsValidFrom: MARCO,
        active: true,
      }),
    ).toBe(true);
    // Sem marco nenhum, a ausência de iat não é motivo para derrubar.
    expect(
      tokenRevoked({
        issuedAtSeconds: undefined,
        sessionsValidFrom: null,
        active: true,
      }),
    ).toBe(false);
  });

  it("a unidade de iat é segundos: milissegundos por engano não revogam nada", () => {
    // Se alguém passar ms como se fossem segundos, o token pareceria emitido
    // muito no futuro. O teste trava a convenção.
    const emSegundos = iat(new Date(MARCO.getTime() - 5 * 60_000));
    expect(
      tokenRevoked({
        issuedAtSeconds: emSegundos,
        sessionsValidFrom: MARCO,
        active: true,
      }),
    ).toBe(true);
  });
});

describe("sessão curta — 'Permanecer conectado' desmarcado", () => {
  const login = MARCO.getTime();

  it("marcado não ganha prazo: vale a sessão longa do NextAuth", () => {
    expect(shortSessionExpiry(true, login)).toBeUndefined();
  });

  it("desmarcado vence no prazo fixo contado do login, nem um ms antes", () => {
    const expiresAt = shortSessionExpiry(false, login);
    expect(expiresAt).toBe(login + SHORT_SESSION_MS);
    expect(shortSessionExpired(expiresAt, login + SHORT_SESSION_MS - 1)).toBe(
      false,
    );
    expect(shortSessionExpired(expiresAt, login + SHORT_SESSION_MS)).toBe(true);
  });

  it("token sem prazo (sessão longa ou emitido antes da regra) nunca vence aqui", () => {
    expect(shortSessionExpired(undefined, login + 365 * 86_400_000)).toBe(
      false,
    );
  });
});

describe("shouldRecheck — cache da conferência", () => {
  const CACHE = 60_000;
  const agora = 1_000_000;

  it("primeira vez sempre confere", () => {
    expect(shouldRecheck(undefined, agora, CACHE)).toBe(true);
  });

  it("dentro da janela não confere; fora, confere", () => {
    expect(shouldRecheck(agora - 1_000, agora, CACHE)).toBe(false);
    expect(shouldRecheck(agora - CACHE, agora, CACHE)).toBe(true);
  });

  it("carimbo no futuro não vira cache eterno", () => {
    expect(shouldRecheck(agora + 10 * CACHE, agora, CACHE)).toBe(true);
  });
});

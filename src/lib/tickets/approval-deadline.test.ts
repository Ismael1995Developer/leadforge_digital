/**
 * O prazo do aprovador. O caso que justifica o módulo inteiro é o pedido
 * enviado na sexta à tarde: com horas corridas ele venceria no domingo, e o
 * principal seria tratado como omisso sem ter tido um dia útil para
 * responder.
 */

import { describe, expect, it } from "vitest";
import {
  approvalDeadline,
  isDeadlineExpired,
  isWithinBusinessHours,
  type BusinessWindow,
} from "./approval-deadline";

/** Seg–sex, 08:00–18:00, São Paulo — o padrão da configuração. */
const UTEIS: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
  countBusinessHoursOnly: true,
};

const CORRIDAS: BusinessWindow = { ...UTEIS, countBusinessHoursOnly: false };

/** Data local de São Paulo (UTC-3) expressa em UTC. */
function sp(iso: string): Date {
  return new Date(`${iso}-03:00`);
}

describe("isWithinBusinessHours", () => {
  it("terça às 10h está dentro", () => {
    expect(isWithinBusinessHours(sp("2026-09-15T10:00:00"), UTEIS)).toBe(true);
  });

  it("sábado nunca está, mesmo em horário comercial", () => {
    expect(isWithinBusinessHours(sp("2026-09-19T10:00:00"), UTEIS)).toBe(false);
  });

  it("antes da abertura e depois do fechamento estão fora", () => {
    expect(isWithinBusinessHours(sp("2026-09-15T07:59:00"), UTEIS)).toBe(false);
    expect(isWithinBusinessHours(sp("2026-09-15T18:00:00"), UTEIS)).toBe(false);
    // 17:59 ainda conta: o fim é exclusivo.
    expect(isWithinBusinessHours(sp("2026-09-15T17:59:00"), UTEIS)).toBe(true);
  });
});

describe("approvalDeadline — horas corridas", () => {
  it("soma direto, sem olhar calendário", () => {
    const venc = approvalDeadline(sp("2026-09-18T16:00:00"), 48, CORRIDAS);
    // Sexta 16h + 48h = domingo 16h.
    expect(venc.toISOString()).toBe(sp("2026-09-20T16:00:00").toISOString());
  });
});

describe("approvalDeadline — horas úteis", () => {
  it("48h a partir de sexta 16h NÃO vencem no domingo", () => {
    // É o caso que motiva o módulo.
    const venc = approvalDeadline(sp("2026-09-18T16:00:00"), 48, UTEIS);
    const corridas = approvalDeadline(sp("2026-09-18T16:00:00"), 48, CORRIDAS);
    expect(venc.getTime()).toBeGreaterThan(corridas.getTime());
    // Cai num dia útil, dentro do expediente.
    expect(
      isWithinBusinessHours(new Date(venc.getTime() - 60_000), UTEIS),
    ).toBe(true);
  });

  it("48h úteis = quase 5 dias de expediente (10h/dia)", () => {
    // Segunda 08:00 + 48h úteis: 10h por dia → termina na sexta às 16h.
    const venc = approvalDeadline(sp("2026-09-14T08:00:00"), 48, UTEIS);
    const parts = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(venc);
    expect(parts).toContain("sex");
    expect(parts).toContain("16:0");
  });

  it("tempo fora do expediente não consome o prazo", () => {
    // Enviado às 17h de terça: só resta 1h útil naquele dia.
    const deSeteDaNoite = approvalDeadline(sp("2026-09-15T19:00:00"), 2, UTEIS);
    const deOitoDaManha = approvalDeadline(sp("2026-09-16T08:00:00"), 2, UTEIS);
    // Quem chega às 19h e quem chega às 8h do dia seguinte vencem junto:
    // as horas da madrugada não contaram para nenhum dos dois.
    expect(deSeteDaNoite.getTime()).toBe(deOitoDaManha.getTime());
  });

  it("um pedido no sábado começa a contar só na segunda", () => {
    const sabado = approvalDeadline(sp("2026-09-19T10:00:00"), 1, UTEIS);
    const segunda = approvalDeadline(sp("2026-09-21T08:00:00"), 1, UTEIS);
    expect(sabado.getTime()).toBe(segunda.getTime());
  });

  it("sem dia útil configurado, cai para horas corridas em vez de travar", () => {
    // Configuração inválida não pode virar laço infinito num cron.
    const semDias: BusinessWindow = { ...UTEIS, businessDays: [] };
    const venc = approvalDeadline(sp("2026-09-15T10:00:00"), 3, semDias);
    expect(venc.toISOString()).toBe(sp("2026-09-15T13:00:00").toISOString());
  });
});

describe("isDeadlineExpired", () => {
  it("compara instantes, sem tolerância implícita", () => {
    const prazo = sp("2026-09-15T12:00:00");
    expect(isDeadlineExpired(prazo, sp("2026-09-15T11:59:59"))).toBe(false);
    expect(isDeadlineExpired(prazo, prazo)).toBe(true);
    expect(isDeadlineExpired(prazo, sp("2026-09-15T12:00:01"))).toBe(true);
  });
});

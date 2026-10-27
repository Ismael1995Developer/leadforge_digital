/**
 * Testes do motor de calendário útil da EMPRESA (2C, etapa 1). Puro — sem
 * Prisma, sem `Date.now()` implícito, sem mock de banco.
 *
 * As datas usadas foram conferidas rodando o algoritmo de Páscoa
 * (Gauss/Meeus) fora do teste, não "de cabeça" — evita um feriado móvel
 * errado passar despercebido. Ver `docs/tickets-2c-fila-sla.md`, etapa 1.
 */

import { describe, expect, it } from "vitest";
import {
  addBusinessDays,
  addBusinessMinutes,
  businessDayKeysBetween,
  businessMinutesBetween,
  CalendarSearchExhaustedError,
  isBusinessDay,
  isBusinessMoment,
  isNationalHoliday,
  nextBusinessInstant,
  type BusinessWindow,
  type CalendarException,
} from "./business-calendar";
import {
  approvalDeadline,
  type BusinessWindow as ApprovalWindow,
} from "./approval-deadline";

const DEFAULT_WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5], // seg-sex
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

/** "AAAA-MM-DD HH:MM" no fuso dado — só para as asserções lerem o instante
 *  como relógio de parede, sem o teste precisar calcular offset UTC na mão. */
function wallClock(at: Date, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(at).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** Instante absoluto a partir de um relógio de parede "AAAA-MM-DD HH:MM" —
 *  usa o próprio motor (`nextBusinessInstant` com janela 0min-1440min não
 *  serviria; construímos via `Date` + comparação de `wallClock`, mais simples
 *  e sem depender do módulo sob teste para gerar seu próprio insumo). */
function atLocal(dateKey: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mi] = hhmm.split(":").map(Number);
  // Chute inicial em UTC, corrigido comparando o relógio de parede que ele
  // produz no fuso alvo — mesma ideia de "aproximação + 1 correção" que
  // `zonedTimeToUtc` já usa (ver lib/usuarios/classify-hours.ts), reescrita
  // aqui só para o teste não depender do módulo sob teste.
  let guess = new Date(Date.UTC(y, m - 1, d, hh, mi));
  for (let i = 0; i < 2; i++) {
    const got = wallClock(guess, timeZone);
    const [gotDate, gotTime] = got.split(" ");
    const [gy, gm, gd] = gotDate.split("-").map(Number);
    const [gh, gmin] = gotTime.split(":").map(Number);
    const wantMs = Date.UTC(y, m - 1, d, hh, mi);
    const gotMs = Date.UTC(gy, gm - 1, gd, gh, gmin);
    guess = new Date(guess.getTime() + (wantMs - gotMs));
  }
  return guess;
}

describe("isNationalHoliday — lista fechada de D6", () => {
  it("os 9 feriados fixos valem em qualquer ano", () => {
    expect(isNationalHoliday("2026-01-01")).toBe(true);
    expect(isNationalHoliday("2026-04-21")).toBe(true);
    expect(isNationalHoliday("2026-05-01")).toBe(true);
    expect(isNationalHoliday("2026-09-07")).toBe(true);
    expect(isNationalHoliday("2026-10-12")).toBe(true);
    expect(isNationalHoliday("2026-11-02")).toBe(true);
    expect(isNationalHoliday("2026-11-15")).toBe(true);
    expect(isNationalHoliday("2026-11-20")).toBe(true);
    expect(isNationalHoliday("2026-12-25")).toBe(true);
  });

  it("Sexta-feira Santa é móvel (via Páscoa) e vale em 2026 e 2027", () => {
    expect(isNationalHoliday("2026-04-03")).toBe(true); // conferido via Gauss/Meeus
    expect(isNationalHoliday("2027-03-26")).toBe(true);
    // A Páscoa em si e a Segunda de Páscoa NÃO são feriado nacional (D6).
    expect(isNationalHoliday("2026-04-05")).toBe(false);
    expect(isNationalHoliday("2026-04-06")).toBe(false);
  });

  it("Carnaval, Corpus Christi e Quarta de Cinzas NÃO são feriado nacional automático (D6, opção A) — só valem por exceção (D7)", () => {
    expect(isNationalHoliday("2026-02-16")).toBe(false); // Carnaval segunda
    expect(isNationalHoliday("2026-02-17")).toBe(false); // Carnaval terça
    expect(isNationalHoliday("2026-06-04")).toBe(false); // Corpus Christi 2026
    expect(isNationalHoliday("2027-05-27")).toBe(false); // Corpus Christi 2027
  });

  it("um dia comum não é feriado", () => {
    expect(isNationalHoliday("2026-01-06")).toBe(false);
  });
});

describe("isBusinessMoment — expediente, fim de semana e feriado", () => {
  it("dentro do expediente, dia útil comum", () => {
    expect(
      isBusinessMoment(
        atLocal("2026-01-06", "08:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(true);
    expect(
      isBusinessMoment(
        atLocal("2026-01-06", "17:59", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(true);
  });

  it("limite do expediente é [início, fim) — fechado exatamente no fim", () => {
    expect(
      isBusinessMoment(
        atLocal("2026-01-06", "18:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(false);
    expect(
      isBusinessMoment(
        atLocal("2026-01-06", "07:59", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(false);
  });

  it("sábado e domingo fecham, mesmo dentro do horário", () => {
    expect(
      isBusinessMoment(
        atLocal("2026-01-10", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(false); // sábado
    expect(
      isBusinessMoment(
        atLocal("2026-01-11", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(false); // domingo
  });

  it("feriado nacional fecha um dia que seria útil", () => {
    // 2026-11-20 é sexta-feira normal E Consciência Negra.
    expect(
      isBusinessMoment(
        atLocal("2026-11-20", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
      ),
    ).toBe(false);
  });

  it("CLOSED por exceção fecha um dia que seria útil (recesso/ponte)", () => {
    const exceptions: CalendarException[] = [
      { date: "2026-01-06", kind: "CLOSED" },
    ];
    expect(
      isBusinessMoment(
        atLocal("2026-01-06", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(false);
  });

  it("OPEN por exceção abre um sábado de plantão, só no horário configurado", () => {
    const exceptions: CalendarException[] = [
      { date: "2026-01-10", kind: "OPEN", start: "09:00", end: "13:00" },
    ];
    expect(
      isBusinessMoment(
        atLocal("2026-01-10", "08:30", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(false);
    expect(
      isBusinessMoment(
        atLocal("2026-01-10", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(true);
    expect(
      isBusinessMoment(
        atLocal("2026-01-10", "13:30", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(false);
  });

  it("OPEN por exceção abre um feriado nacional — exceção vale mais que feriado (precedência)", () => {
    const exceptions: CalendarException[] = [
      { date: "2026-11-20", kind: "OPEN", start: "09:00", end: "12:00" },
    ];
    expect(
      isBusinessMoment(
        atLocal("2026-11-20", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(true);
    expect(
      isBusinessMoment(
        atLocal("2026-11-20", "15:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(false);
  });

  it("CLOSED por exceção vale mais que a regra da semana mesmo sem feriado — precedência exceção > feriado > semana", () => {
    // 2026-01-12 é segunda-feira comum (nem feriado, nem fim de semana).
    const exceptions: CalendarException[] = [
      { date: "2026-01-12", kind: "CLOSED" },
    ];
    expect(
      isBusinessMoment(
        atLocal("2026-01-12", "10:00", "America/Sao_Paulo"),
        DEFAULT_WINDOW,
        exceptions,
      ),
    ).toBe(false);
  });
});

describe("nextBusinessInstant", () => {
  it("já dentro do expediente: devolve o mesmo instante", () => {
    const at = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");
    expect(nextBusinessInstant(at, DEFAULT_WINDOW).getTime()).toBe(
      at.getTime(),
    );
  });

  it("antes da abertura, mesmo dia: avança só até o início do expediente", () => {
    const at = atLocal("2026-01-06", "05:00", "America/Sao_Paulo");
    expect(
      wallClock(nextBusinessInstant(at, DEFAULT_WINDOW), "America/Sao_Paulo"),
    ).toBe("2026-01-06 08:00");
  });

  it("depois do fim do expediente numa sexta: pula fim de semana até segunda", () => {
    const at = atLocal("2026-01-09", "20:00", "America/Sao_Paulo"); // sexta
    expect(
      wallClock(nextBusinessInstant(at, DEFAULT_WINDOW), "America/Sao_Paulo"),
    ).toBe("2026-01-12 08:00");
  });

  it("sem nenhum dia útil configurado, devolve o próprio instante (não há 'próxima abertura')", () => {
    const window: BusinessWindow = { ...DEFAULT_WINDOW, businessDays: [] };
    const at = atLocal("2026-01-06", "20:00", "America/Sao_Paulo");
    expect(nextBusinessInstant(at, window).getTime()).toBe(at.getTime());
  });
});

describe("addBusinessDays — D1 (urgente D+1, padrão D+3, nunca hora acumulada)", () => {
  it("entrada terça 15h: +1 dia útil (urgente) = quarta 15h", () => {
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo"); // terça
    const result = addBusinessDays(from, 1, DEFAULT_WINDOW);
    expect(wallClock(result, "America/Sao_Paulo")).toBe("2026-01-07 15:00");
  });

  it("entrada terça 15h: +3 dias úteis (padrão) = sexta 15h", () => {
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo"); // terça
    const result = addBusinessDays(from, 3, DEFAULT_WINDOW);
    expect(wallClock(result, "America/Sao_Paulo")).toBe("2026-01-09 15:00");
  });

  it("entrada sexta 20h (fora da janela) conta a partir de segunda 08h — depois soma os dias úteis dali", () => {
    const from = atLocal("2026-01-09", "20:00", "America/Sao_Paulo"); // sexta, fechado
    const urgente = addBusinessDays(from, 1, DEFAULT_WINDOW);
    // Âncora: segunda 08h. +1 dia útil a partir dela = terça 08h.
    expect(wallClock(urgente, "America/Sao_Paulo")).toBe("2026-01-13 08:00");
  });

  it("um feriado no meio do intervalo empurra a contagem em um dia", () => {
    // 2026-11-20 (sexta) é Consciência Negra. Sem feriado, quinta 19/11 +3
    // dias úteis cairia em terça 24/11; com o feriado, cai um dia depois.
    const from = atLocal("2026-11-19", "15:00", "America/Sao_Paulo"); // quinta
    const semFeriado = addBusinessDays(from, 3, { ...DEFAULT_WINDOW }, []);
    const comFeriadoNacional = semFeriado; // o feriado É automático (D6) — mesma chamada
    expect(wallClock(comFeriadoNacional, "America/Sao_Paulo")).toBe(
      "2026-11-25 15:00",
    );

    // Prova por contraste: se o dia 20/11 fosse reaberto por exceção OPEN
    // cobrindo 15h, o feriado deixaria de "empurrar" a contagem.
    const reaberto = addBusinessDays(from, 3, DEFAULT_WINDOW, [
      { date: "2026-11-20", kind: "OPEN", start: "08:00", end: "18:00" },
    ]);
    expect(wallClock(reaberto, "America/Sao_Paulo")).toBe("2026-11-24 15:00");
  });

  it("uma exceção CLOSED num dia útil empurra a contagem, igual a um feriado", () => {
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo"); // terça
    const result = addBusinessDays(from, 1, DEFAULT_WINDOW, [
      { date: "2026-01-07", kind: "CLOSED" }, // fecha a quarta, que seria o D+1
    ]);
    // Sem a quarta, o próximo dia útil é quinta.
    expect(wallClock(result, "America/Sao_Paulo")).toBe("2026-01-08 15:00");
  });

  it("janela sem nenhum dia útil configurado cai para dias corridos (24h cada)", () => {
    const window: BusinessWindow = { ...DEFAULT_WINDOW, businessDays: [] };
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");
    const result = addBusinessDays(from, 3, window);
    expect(result.getTime()).toBe(from.getTime() + 3 * 24 * 3_600_000);
  });
});

describe("D+3 dias úteis ≠ 72 horas de expediente acumuladas (D1 — a ambiguidade que a decisão fechou)", () => {
  it("addBusinessDays(3) e addBusinessMinutes(72h) divergem — 72h de expediente demoram muito mais que 3 dias úteis", () => {
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo"); // terça
    const porDias = addBusinessDays(from, 3, DEFAULT_WINDOW); // sexta 15h (mesma semana)
    const porHorasAcumuladas = addBusinessMinutes(
      from,
      72 * 60,
      DEFAULT_WINDOW,
    ); // 72h de expediente

    expect(porDias.getTime()).not.toBe(porHorasAcumuladas.getTime());
    // 72h ÷ 10h/dia = 7,2 dias úteis — mais que o dobro dos 3 dias úteis reais.
    const diferencaDias =
      (porHorasAcumuladas.getTime() - porDias.getTime()) / (24 * 3_600_000);
    expect(diferencaDias).toBeGreaterThan(3);
  });
});

describe("addBusinessMinutes / businessMinutesBetween — só para exibição (D19), nunca para o prazo", () => {
  it("businessMinutesBetween(a, addBusinessMinutes(a, m)) === m — dentro de um único dia", () => {
    const a = atLocal("2026-01-06", "09:00", "America/Sao_Paulo");
    const b = addBusinessMinutes(a, 120, DEFAULT_WINDOW);
    expect(businessMinutesBetween(a, b, DEFAULT_WINDOW)).toBe(120);
  });

  it("businessMinutesBetween(a, addBusinessMinutes(a, m)) === m — atravessando um fim de semana", () => {
    const a = atLocal("2026-01-09", "16:00", "America/Sao_Paulo"); // sexta
    const m = 900; // mais que o resto da sexta (120min) — estoura pro fim de semana
    const b = addBusinessMinutes(a, m, DEFAULT_WINDOW);
    expect(businessMinutesBetween(a, b, DEFAULT_WINDOW)).toBe(m);
  });

  it("businessMinutesBetween(a, addBusinessMinutes(a, m)) === m — atravessando um feriado nacional", () => {
    const a = atLocal("2026-11-19", "17:00", "America/Sao_Paulo"); // quinta, 1h antes do fim
    const m = 400; // estoura a quinta, pula sexta (feriado) e o fim de semana
    const b = addBusinessMinutes(a, m, DEFAULT_WINDOW);
    expect(businessMinutesBetween(a, b, DEFAULT_WINDOW)).toBe(m);
  });

  it("businessMinutesBetween é negativo quando o segundo instante vem antes do primeiro", () => {
    const a = atLocal("2026-01-06", "09:00", "America/Sao_Paulo");
    const b = addBusinessMinutes(a, 120, DEFAULT_WINDOW);
    expect(businessMinutesBetween(b, a, DEFAULT_WINDOW)).toBe(-120);
  });

  it("janela sem dia útil: businessMinutesBetween cai para minutos corridos", () => {
    const window: BusinessWindow = { ...DEFAULT_WINDOW, businessDays: [] };
    const a = atLocal("2026-01-06", "09:00", "America/Sao_Paulo");
    const b = new Date(a.getTime() + 500 * 60_000);
    expect(businessMinutesBetween(a, b, window)).toBe(500);
  });
});

describe("paridade com approvalDeadline (2B) — mesmo resultado quando não há feriado no intervalo, e o relógio de 48h continua intocado", () => {
  it("48h úteis de sexta 16h batem entre approvalDeadline e addBusinessMinutes (diferença < 5 min, o passo do approvalDeadline)", () => {
    const approvalWindow: ApprovalWindow = {
      businessDays: [1, 2, 3, 4, 5],
      businessStart: "08:00",
      businessEnd: "18:00",
      timezone: "America/Sao_Paulo",
      countBusinessHoursOnly: true,
    };
    const from = atLocal("2026-01-09", "16:00", "America/Sao_Paulo"); // sexta, sem feriado no caminho

    const daAprovacao = approvalDeadline(from, 48, approvalWindow);
    const daFila = addBusinessMinutes(from, 48 * 60, DEFAULT_WINDOW);

    const diffMinutes =
      Math.abs(daAprovacao.getTime() - daFila.getTime()) / 60_000;
    expect(diffMinutes).toBeLessThan(5);
  });
});

describe("horário de verão — America/Sao_Paulo em 2018 (Brasil não usa DST desde 2019) e um fuso com DST vigente", () => {
  it("América/Sao_Paulo 2018-01 (verão, UTC-2): expediente e D+1 calculados certos", () => {
    const from = atLocal("2018-01-09", "15:00", "America/Sao_Paulo"); // terça, período de DST em 2018
    expect(isBusinessMoment(from, DEFAULT_WINDOW)).toBe(true);
    const result = addBusinessDays(from, 1, DEFAULT_WINDOW);
    expect(wallClock(result, "America/Sao_Paulo")).toBe("2018-01-10 15:00");
  });

  it("América/Sao_Paulo 2018-06 (fora do DST, UTC-3): mesmo cálculo, resultado equivalente em relógio de parede", () => {
    const from = atLocal("2018-06-05", "15:00", "America/Sao_Paulo"); // terça, fora do período de DST
    const result = addBusinessDays(from, 1, DEFAULT_WINDOW);
    expect(wallClock(result, "America/Sao_Paulo")).toBe("2018-06-06 15:00");
  });

  it("fuso com DST vigente hoje (America/New_York): expediente e D+3 calculados certos nos dois lados da mudança de horário", () => {
    const window: BusinessWindow = {
      ...DEFAULT_WINDOW,
      timezone: "America/New_York",
    };
    const noInverno = atLocal("2026-01-06", "15:00", "America/New_York"); // terça, EST (UTC-5)
    expect(
      wallClock(addBusinessDays(noInverno, 3, window), "America/New_York"),
    ).toBe("2026-01-09 15:00");

    const noVerao = atLocal("2026-07-07", "15:00", "America/New_York"); // terça, EDT (UTC-4)
    expect(
      wallClock(addBusinessDays(noVerao, 3, window), "America/New_York"),
    ).toBe("2026-07-10 15:00");
  });
});

describe("teto de busca esgotado — falha explícita, nunca um prazo parcial", () => {
  /** `days` exceções CLOSED consecutivas a partir de `startDateKey`. */
  function closedExceptionsFrom(
    startDateKey: string,
    days: number,
  ): CalendarException[] {
    const [y, m, d] = startDateKey.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, d));
    const exceptions: CalendarException[] = [];
    for (let i = 0; i < days; i++) {
      const dt = new Date(start.getTime() + i * 24 * 3_600_000);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
      exceptions.push({ date: key, kind: "CLOSED" });
    }
    return exceptions;
  }

  it("nextBusinessInstant lança CalendarSearchExhaustedError quando o calendário está totalmente fechado a partir de `from`", () => {
    // `addBusinessDays` encadeia até duas buscas de ~366 passos (a âncora e
    // o ajuste final de chegada) — 800 dias fechados garante estourar as
    // duas, não só uma, nos testes abaixo que dependem disso.
    const exceptions = closedExceptionsFrom("2026-01-01", 800);
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");

    const inicio = Date.now();
    expect(() => nextBusinessInstant(from, DEFAULT_WINDOW, exceptions)).toThrow(
      CalendarSearchExhaustedError,
    );
    // Não trava (o teto de ~366 passos garante isso): a falha chega rápido
    // de verdade, não só "não deu timeout do runner".
    expect(Date.now() - inicio).toBeLessThan(500);
  });

  it("addBusinessDays lança quando nem a âncora (from) consegue abrir — calendário totalmente fechado", () => {
    const exceptions = closedExceptionsFrom("2026-01-01", 800);
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");

    expect(() => addBusinessDays(from, 3, DEFAULT_WINDOW, exceptions)).toThrow(
      CalendarSearchExhaustedError,
    );
  });

  it("addBusinessDays lança quando `from` está aberto mas não há dias úteis suficientes À FRENTE (limite excedido na contagem, não na âncora)", () => {
    // `from` (terça 06/01) está aberto — a âncora nem precisa buscar nada.
    // Só a partir do dia SEGUINTE é que fecha por 800 dias: prova que é a
    // CONTAGEM de dias úteis que estoura o teto, um ponto de falha distinto
    // da âncora testada acima.
    const exceptions = closedExceptionsFrom("2026-01-07", 800);
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");
    expect(isBusinessMoment(from, DEFAULT_WINDOW)).toBe(true);

    let captured: unknown;
    try {
      addBusinessDays(from, 3, DEFAULT_WINDOW, exceptions);
    } catch (e) {
      captured = e;
    }
    expect(captured).toBeInstanceOf(CalendarSearchExhaustedError);
    expect((captured as Error).message).toMatch(/dias úteis/i);
  });

  it("pedir mais dias úteis do que o teto consegue confirmar também falha explicitamente (limite excedido), mesmo sem nenhuma exceção configurada", () => {
    // Numa semana comum (5 dias úteis em 7), 366 passos de UM DIA alcançam
    // no máximo ~262 dias úteis — pedir 500 estoura o teto de busca mesmo
    // com o calendário normal, sem feriado nem exceção nenhuma.
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");
    expect(() => addBusinessDays(from, 500, DEFAULT_WINDOW)).toThrow(
      CalendarSearchExhaustedError,
    );
  });

  it("nenhuma das falhas acima trava — todas completam rápido, contadas em iterações (teto), não em tempo de relógio", () => {
    const exceptions = closedExceptionsFrom("2026-01-01", 800);
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");
    const inicio = Date.now();
    for (let i = 0; i < 20; i++) {
      expect(() =>
        addBusinessDays(from, 3, DEFAULT_WINDOW, exceptions),
      ).toThrow(CalendarSearchExhaustedError);
    }
    expect(Date.now() - inicio).toBeLessThan(1000);
  });

  it("addBusinessMinutes e businessMinutesBetween (só exibição, D19) preservam o fallback silencioso — não lançam", () => {
    // Diferente de addBusinessDays/nextBusinessInstant: aqui um valor
    // aproximado é inofensivo (não é o prazo), então o comportamento de
    // antes desta correção continua valendo, sem alteração.
    const exceptions = closedExceptionsFrom("2026-01-01", 800);
    const from = atLocal("2026-01-06", "15:00", "America/Sao_Paulo");

    expect(() =>
      addBusinessMinutes(from, 120, DEFAULT_WINDOW, exceptions),
    ).not.toThrow();
    const depois = addBusinessMinutes(from, 120, DEFAULT_WINDOW, exceptions);
    expect(() =>
      businessMinutesBetween(from, depois, DEFAULT_WINDOW, exceptions),
    ).not.toThrow();
  });
});

describe("businessDayKeysBetween / isBusinessDay — contagem de DIAS (Metas)", () => {
  it("novembro/2026 tem 19 dias úteis: Finados (seg 02) e Consciência Negra (sex 20) saem; o dia 15 cai no domingo", () => {
    const keys = businessDayKeysBetween(
      "2026-11-01",
      "2026-11-30",
      DEFAULT_WINDOW,
    );
    expect(keys).toHaveLength(19);
    expect(keys).not.toContain("2026-11-02");
    expect(keys).not.toContain("2026-11-20");
    expect(keys[0]).toBe("2026-11-03");
    expect(keys[keys.length - 1]).toBe("2026-11-30");
  });

  it("abril/2026 tem 20 dias úteis: Sexta-feira Santa (03) e Tiradentes (21) saem", () => {
    const keys = businessDayKeysBetween(
      "2026-04-01",
      "2026-04-30",
      DEFAULT_WINDOW,
    );
    expect(keys).toHaveLength(20);
    expect(isBusinessDay("2026-04-03", DEFAULT_WINDOW)).toBe(false);
    expect(isBusinessDay("2026-04-21", DEFAULT_WINDOW)).toBe(false);
    expect(isBusinessDay("2026-04-02", DEFAULT_WINDOW)).toBe(true);
  });

  it("exceção OPEN conta o sábado; CLOSED tira o dia de semana", () => {
    const exceptions: CalendarException[] = [
      { date: "2026-11-07", kind: "OPEN", start: "09:00", end: "13:00" },
      { date: "2026-11-24", kind: "CLOSED" },
    ];
    const keys = businessDayKeysBetween(
      "2026-11-01",
      "2026-11-30",
      DEFAULT_WINDOW,
      exceptions,
    );
    expect(keys).toHaveLength(19);
    expect(keys).toContain("2026-11-07");
    expect(keys).not.toContain("2026-11-24");
    expect(isBusinessDay("2026-11-07", DEFAULT_WINDOW, exceptions)).toBe(true);
    expect(isBusinessDay("2026-11-24", DEFAULT_WINDOW, exceptions)).toBe(false);
  });

  it("exceção OPEN tem precedência sobre feriado nacional", () => {
    expect(
      isBusinessDay("2026-11-02", DEFAULT_WINDOW, [
        { date: "2026-11-02", kind: "OPEN" },
      ]),
    ).toBe(true);
  });

  it("intervalo de um dia só, inclusivo nas duas pontas", () => {
    expect(
      businessDayKeysBetween("2026-11-03", "2026-11-03", DEFAULT_WINDOW),
    ).toEqual(["2026-11-03"]);
    expect(
      businessDayKeysBetween("2026-11-01", "2026-11-01", DEFAULT_WINDOW),
    ).toEqual([]);
  });

  it("sem dias configurados, todo dia conta (mesmo fallback de addBusinessDays)", () => {
    const sem: BusinessWindow = { ...DEFAULT_WINDOW, businessDays: [] };
    expect(
      businessDayKeysBetween("2026-11-01", "2026-11-30", sem),
    ).toHaveLength(30);
    expect(isBusinessDay("2026-11-02", sem)).toBe(true);
  });

  it("intervalo invertido devolve vazio; ano bissexto inteiro cabe; mais de 366 dias lança", () => {
    expect(
      businessDayKeysBetween("2026-11-30", "2026-11-01", DEFAULT_WINDOW),
    ).toEqual([]);
    const todos: BusinessWindow = {
      ...DEFAULT_WINDOW,
      businessDays: [0, 1, 2, 3, 4, 5, 6],
    };
    // 2028 é bissexto: 366 dias, menos os 10 feriados nacionais.
    expect(
      businessDayKeysBetween("2028-01-01", "2028-12-31", todos),
    ).toHaveLength(356);
    expect(() =>
      businessDayKeysBetween("2026-01-01", "2027-01-02", DEFAULT_WINDOW),
    ).toThrow(RangeError);
  });

  it("data inválida lança em vez de contar errado", () => {
    expect(() =>
      businessDayKeysBetween("2026-02-30", "2026-03-10", DEFAULT_WINDOW),
    ).toThrow(RangeError);
    expect(() => isBusinessDay("26-11-03", DEFAULT_WINDOW)).toThrow(RangeError);
  });
});

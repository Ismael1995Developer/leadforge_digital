import { describe, it, expect } from "vitest";
import { addTaskRecurrence, describeTaskRecurrence } from "./recurrence";

// Datas em UTC explícito (mesma convenção das funções testadas) — evita
// qualquer sensibilidade ao fuso do ambiente de teste.
const iso = (s: string) => new Date(s);

describe("addTaskRecurrence — DAILY", () => {
  it("avança exatamente 1 dia, preservando o horário", () => {
    const base = iso("2026-08-17T09:15:00.000Z");
    const next = addTaskRecurrence(base, "DAILY", base);
    expect(next.toISOString()).toBe("2026-08-18T09:15:00.000Z");
  });
});

describe("addTaskRecurrence — WEEKLY (preserva dia da semana e horário)", () => {
  it("avança 7 dias a partir do dueDate anterior — mesmo dia da semana, mesmo horário", () => {
    // 2026-08-17 é uma segunda-feira.
    const base = iso("2026-08-17T08:30:00.000Z");
    const next = addTaskRecurrence(base, "WEEKLY", base);
    expect(next.toISOString()).toBe("2026-08-24T08:30:00.000Z");
    expect(next.getUTCDay()).toBe(base.getUTCDay());
  });

  it("conclusão atrasada (terça) não desloca a próxima ocorrência — continua ancorada na segunda", () => {
    // `fromDate` é sempre o dueDate CONFIGURADO da ocorrência anterior
    // (segunda 08:30), nunca o momento em que foi de fato concluída (a
    // função nem recebe esse dado) — simula completar 1 dia depois só
    // confirmando que o cálculo ignora completamente esse "agora".
    const configuredMonday = iso("2026-08-17T08:30:00.000Z"); // segunda
    const actualCompletionTuesday = iso("2026-08-18T14:00:00.000Z"); // terça — nunca usado no cálculo
    void actualCompletionTuesday;

    const next = addTaskRecurrence(
      configuredMonday,
      "WEEKLY",
      configuredMonday,
    );
    expect(next.getUTCDay()).toBe(1); // segunda-feira (1 = Monday em getUTCDay)
    expect(next.toISOString()).toBe("2026-08-24T08:30:00.000Z");
  });

  it("encadeando várias semanas seguidas nunca deriva do dia/horário original", () => {
    const base = iso("2026-08-17T08:30:00.000Z");
    let cursor = base;
    for (let i = 0; i < 10; i++) {
      cursor = addTaskRecurrence(cursor, "WEEKLY", base);
      expect(cursor.getUTCDay()).toBe(base.getUTCDay());
      expect(cursor.getUTCHours()).toBe(8);
      expect(cursor.getUTCMinutes()).toBe(30);
    }
  });
});

describe("addTaskRecurrence — BIWEEKLY", () => {
  it("avança 14 dias, preservando dia da semana e horário", () => {
    const base = iso("2026-08-17T16:00:00.000Z"); // segunda
    const next = addTaskRecurrence(base, "BIWEEKLY", base);
    expect(next.toISOString()).toBe("2026-08-31T16:00:00.000Z");
    expect(next.getUTCDay()).toBe(base.getUTCDay());
  });
});

describe("addTaskRecurrence — MONTHLY (calendário real, não +30 dias)", () => {
  it("15/08 → 15/09 → 15/10 (exemplo do briefing)", () => {
    const base = iso("2026-08-15T09:00:00.000Z");
    const sep = addTaskRecurrence(base, "MONTHLY", base);
    expect(sep.toISOString()).toBe("2026-09-15T09:00:00.000Z");
    const oct = addTaskRecurrence(sep, "MONTHLY", base);
    expect(oct.toISOString()).toBe("2026-10-15T09:00:00.000Z");
  });

  it("nunca é '+30 dias' — 31/01 para fevereiro cai no último dia do mês, não 30 dias depois", () => {
    const base = iso("2026-01-31T10:00:00.000Z");
    const next = addTaskRecurrence(base, "MONTHLY", base);
    // +30 dias daria 02/03; calendário real dá 28/02 (2026 não é bissexto).
    expect(next.toISOString()).toBe("2026-02-28T10:00:00.000Z");
  });

  it("fim de mês: dia 31 configurado NÃO fica preso em 28 para sempre — volta a mirar 31 em março", () => {
    const base = iso("2026-01-31T10:00:00.000Z");
    const feb = addTaskRecurrence(base, "MONTHLY", base); // clampado em 28
    expect(feb.getUTCDate()).toBe(28);

    // A âncora (`base`, dia 31) é reaplicada a cada cálculo — o mês seguinte
    // usa `feb` só para saber "estamos em fevereiro, o próximo é março", mas
    // o DIA vem de `base`, nunca do resultado clampado anterior.
    const mar = addTaskRecurrence(feb, "MONTHLY", base);
    expect(mar.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });

  it("ano bissexto: dia 29 configurado usa 29/02 quando o ano permite", () => {
    const base = iso("2028-01-29T12:00:00.000Z"); // 2028 é bissexto
    const feb = addTaskRecurrence(base, "MONTHLY", base);
    expect(feb.toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });

  it("dezembro → janeiro do ano seguinte (virada de ano)", () => {
    const base = iso("2026-12-10T07:00:00.000Z");
    const next = addTaskRecurrence(base, "MONTHLY", base);
    expect(next.toISOString()).toBe("2027-01-10T07:00:00.000Z");
  });

  it("encadeando 14 meses seguidos nunca deriva o dia (dia 31 sempre volta a 31 nos meses com 31 dias)", () => {
    const base = iso("2026-01-31T10:00:00.000Z");
    let cursor = base;
    const days31 = new Set([1, 3, 5, 7, 8, 10, 12]); // meses (1-indexed) com 31 dias
    for (let i = 0; i < 14; i++) {
      cursor = addTaskRecurrence(cursor, "MONTHLY", base);
      const month = cursor.getUTCMonth() + 1;
      if (days31.has(month)) {
        expect(cursor.getUTCDate()).toBe(31);
      }
      expect(cursor.getUTCHours()).toBe(10);
    }
  });
});

describe("addTaskRecurrence — sem baseDate (fallback usa o próprio fromDate)", () => {
  it("baseDate ausente/null usa fromDate como âncora (retrocompat com dado legado)", () => {
    const base = iso("2026-08-17T08:30:00.000Z");
    const next = addTaskRecurrence(base, "WEEKLY", null);
    expect(next.toISOString()).toBe("2026-08-24T08:30:00.000Z");
  });
});

describe("describeTaskRecurrence — texto PT-BR de dia/horário aplicável", () => {
  it("DAILY", () => {
    expect(
      describeTaskRecurrence("DAILY", iso("2026-08-17T09:00:00.000Z")),
    ).toBe("Diariamente, 09:00");
  });

  it("WEEKLY", () => {
    // 2026-08-17 é segunda-feira.
    expect(
      describeTaskRecurrence("WEEKLY", iso("2026-08-17T08:15:00.000Z")),
    ).toBe("Toda segunda-feira, 08:15");
  });

  it("BIWEEKLY", () => {
    expect(
      describeTaskRecurrence("BIWEEKLY", iso("2026-08-21T16:30:00.000Z")),
    ).toBe("A cada 2 semanas (sexta-feira), 16:30");
  });

  it("MONTHLY", () => {
    expect(
      describeTaskRecurrence("MONTHLY", iso("2026-01-31T10:00:00.000Z")),
    ).toBe("Todo dia 31, 10:00");
  });
});

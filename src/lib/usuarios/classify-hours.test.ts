import { describe, expect, it, vi, afterEach } from "vitest";
import {
  classifyHumanSeconds,
  evaluateScheduleWindow,
  todayDateOnlyUtc,
  type ScheduleSnapshot,
} from "./classify-hours";

/**
 * Helper: instante UTC correspondente a um horário de parede em
 * America/Sao_Paulo (UTC-3, sem horário de verão desde 2019 — offset fixo,
 * seguro de hardcodar num teste). Nunca usa `new Date(y,m,d,h,m)` (construtor
 * local) — só `Date.UTC`, então o resultado do teste NÃO depende do TZ do
 * processo/container que roda a suíte (cobre o requisito de teste #7).
 */
function spInstant(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
): Date {
  return new Date(Date.UTC(y, m - 1, d, hh + 3, mm, 0));
}

const SP_TZ = "America/Sao_Paulo";

// 2026-03-02 é uma segunda-feira; 2026-03-07 é sábado — datas fixas usadas
// em todos os testes abaixo pra manter os cálculos previsíveis.
const MONDAY = [2026, 3, 2] as const;
const SATURDAY = [2026, 3, 7] as const;

function baseSnapshot(
  overrides: Partial<ScheduleSnapshot> = {},
): ScheduleSnapshot {
  return {
    workDays: [1, 2, 3, 4, 5],
    workStart: "08:00",
    workEnd: "17:30",
    breaks: [],
    timezone: SP_TZ,
    ...overrides,
  };
}

describe("classifyHumanSeconds — Fase 8.5", () => {
  it("1. 08:00–17:00 dentro da jornada (08:00–17:30) → 100% regular", () => {
    const start = spInstant(...MONDAY, 8, 0);
    const end = spInstant(...MONDAY, 17, 0);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(9 * 3600);
    expect(result.overtimeSeconds).toBe(0);
  });

  it("2. 17:00–19:00 com jornada até 17:30 → split correto (exemplo do briefing)", () => {
    const start = spInstant(...MONDAY, 17, 0);
    const end = spInstant(...MONDAY, 19, 0);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(30 * 60); // 30min
    expect(result.overtimeSeconds).toBe(90 * 60); // 1h30
    expect(result.regularSeconds + result.overtimeSeconds).toBe(2 * 3600); // total 2h
  });

  it("2b. início manual às 07:30 com jornada 08:00–17:30 → trecho antes do início é hora extra, resto é normal", () => {
    const start = spInstant(...MONDAY, 7, 30);
    const end = spInstant(...MONDAY, 8, 10);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.overtimeSeconds).toBe(30 * 60); // 07:30–08:00
    expect(result.regularSeconds).toBe(10 * 60); // 08:00–08:10
    expect(result.regularSeconds + result.overtimeSeconds).toBe(40 * 60);
  });

  it("3. sessão antes do expediente → 100% overtime", () => {
    const start = spInstant(...MONDAY, 6, 0);
    const end = spInstant(...MONDAY, 7, 30);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(0);
    expect(result.overtimeSeconds).toBe(90 * 60);
  });

  it("4. sábado (dia não trabalhado) → 100% overtime", () => {
    const start = spInstant(...SATURDAY, 9, 0);
    const end = spInstant(...SATURDAY, 13, 0);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(0);
    expect(result.overtimeSeconds).toBe(4 * 3600);
  });

  it("5. trabalho durante o break configurado → overtime naquele trecho", () => {
    const snapshot = baseSnapshot({
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    });
    // 11:30–13:30: 30min antes do break (regular) + 1h de break (overtime) +
    // 30min depois do break (regular) = 1h regular, 1h overtime, 2h total.
    const start = spInstant(...MONDAY, 11, 30);
    const end = spInstant(...MONDAY, 13, 30);
    const result = classifyHumanSeconds(start, end, snapshot);

    expect(result.regularSeconds).toBe(3600);
    expect(result.overtimeSeconds).toBe(3600);
  });

  it("6. sessão atravessando meia-noite, fora do expediente nos dois dias → 100% overtime", () => {
    const start = spInstant(2026, 3, 2, 23, 30); // segunda 23:30
    const end = spInstant(2026, 3, 3, 0, 30); // terça 00:30
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(0);
    expect(result.overtimeSeconds).toBe(3600);
  });

  it("6b. sessão atravessando múltiplos dias, com regular em cada ponta", () => {
    // segunda 16:00 → terça 09:00 (17h de sessão): 1h30 regular na ponta de
    // segunda (16:00–17:30) + 1h regular na ponta de terça (08:00–09:00).
    const start = spInstant(2026, 3, 2, 16, 0);
    const end = spInstant(2026, 3, 3, 9, 0);
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    expect(result.regularSeconds).toBe(2.5 * 3600);
    expect(result.overtimeSeconds).toBe(17 * 3600 - 2.5 * 3600);
    expect(result.regularSeconds + result.overtimeSeconds).toBe(17 * 3600);
  });

  it("6c. sessão de sexta à noite até domingo (múltiplos dias, todos não úteis) → 100% overtime", () => {
    const start = spInstant(2026, 3, 6, 20, 0); // sexta 20:00 (após o expediente)
    const end = spInstant(2026, 3, 8, 10, 0); // domingo 10:00
    const result = classifyHumanSeconds(start, end, baseSnapshot());

    const totalSeconds = Math.floor((end.getTime() - start.getTime()) / 1000);
    expect(result.regularSeconds).toBe(0);
    expect(result.overtimeSeconds).toBe(totalSeconds);
  });

  it("7. timezone America/Sao_Paulo classificado corretamente independente do TZ do processo/container", () => {
    const snapshot = baseSnapshot();
    const start = spInstant(...MONDAY, 17, 0);
    const end = spInstant(...MONDAY, 19, 0);

    const originalTz = process.env.TZ;
    try {
      // Fuso oposto extremo (UTC+14) — se o algoritmo dependesse do TZ do
      // container/processo em vez de usar `timeZone` explícito via Intl, o
      // resultado mudaria aqui.
      process.env.TZ = "Pacific/Kiritimati";
      const result = classifyHumanSeconds(start, end, snapshot);
      expect(result.regularSeconds).toBe(30 * 60);
      expect(result.overtimeSeconds).toBe(90 * 60);
    } finally {
      process.env.TZ = originalTz;
    }
  });

  it("13. regular + overtime === seconds sempre, em todos os cenários acima e num intervalo aleatório", () => {
    const snapshot = baseSnapshot({
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    });
    const cases: [Date, Date][] = [
      [spInstant(...MONDAY, 8, 0), spInstant(...MONDAY, 17, 0)],
      [spInstant(...MONDAY, 17, 0), spInstant(...MONDAY, 19, 0)],
      [spInstant(...MONDAY, 6, 0), spInstant(...MONDAY, 7, 30)],
      [spInstant(...SATURDAY, 9, 0), spInstant(...SATURDAY, 13, 0)],
      [spInstant(...MONDAY, 11, 30), spInstant(...MONDAY, 13, 30)],
      [spInstant(2026, 3, 2, 23, 30), spInstant(2026, 3, 3, 0, 30)],
      [spInstant(2026, 3, 6, 20, 0), spInstant(2026, 3, 8, 10, 0)],
    ];
    for (const [start, end] of cases) {
      const totalSeconds = Math.floor((end.getTime() - start.getTime()) / 1000);
      const result = classifyHumanSeconds(start, end, snapshot);
      expect(result.regularSeconds).toBeGreaterThanOrEqual(0);
      expect(result.regularSeconds).toBeLessThanOrEqual(totalSeconds);
      expect(result.regularSeconds + result.overtimeSeconds).toBe(totalSeconds);
    }
  });

  it("sessão de duração zero → regular e overtime zerados", () => {
    const t = spInstant(...MONDAY, 10, 0);
    const result = classifyHumanSeconds(t, t, baseSnapshot());
    expect(result).toEqual({ regularSeconds: 0, overtimeSeconds: 0 });
  });

  it("workStart/workEnd inválidos (jornada não configurada de verdade) → 100% overtime, sem lançar erro", () => {
    const snapshot = baseSnapshot({
      workStart: "not-a-time",
      workEnd: "18:00",
    });
    const start = spInstant(...MONDAY, 9, 0);
    const end = spInstant(...MONDAY, 10, 0);
    const result = classifyHumanSeconds(start, end, snapshot);

    expect(result.regularSeconds).toBe(0);
    expect(result.overtimeSeconds).toBe(3600);
  });
});

describe("evaluateScheduleWindow — Fase 10 (monitor de atividade)", () => {
  it("dentro da janela (segunda 10:00, jornada 08:00-17:30) → withinWindow true", () => {
    const result = evaluateScheduleWindow(
      spInstant(...MONDAY, 10, 0),
      baseSnapshot(),
    );
    expect(result).toEqual({ withinWindow: true, reason: null });
  });

  it("antes do início (segunda 07:00) → before-start", () => {
    const result = evaluateScheduleWindow(
      spInstant(...MONDAY, 7, 0),
      baseSnapshot(),
    );
    expect(result).toEqual({ withinWindow: false, reason: "before-start" });
  });

  it("depois do fim (segunda 18:00, jornada até 17:30) → after-end", () => {
    const result = evaluateScheduleWindow(
      spInstant(...MONDAY, 18, 0),
      baseSnapshot(),
    );
    expect(result).toEqual({ withinWindow: false, reason: "after-end" });
  });

  it("durante o break configurado → break", () => {
    const snapshot = baseSnapshot({
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    });
    const result = evaluateScheduleWindow(
      spInstant(...MONDAY, 12, 30),
      snapshot,
    );
    expect(result).toEqual({ withinWindow: false, reason: "break" });
  });

  it("logo no início/fim do break (bordas) — início inclusivo, fim exclusivo", () => {
    const snapshot = baseSnapshot({
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    });
    expect(
      evaluateScheduleWindow(spInstant(...MONDAY, 12, 0), snapshot).reason,
    ).toBe("break");
    expect(
      evaluateScheduleWindow(spInstant(...MONDAY, 13, 0), snapshot)
        .withinWindow,
    ).toBe(true);
  });

  it("sábado (dia não útil) → off-day, mesmo dentro do range de horário", () => {
    const result = evaluateScheduleWindow(
      spInstant(...SATURDAY, 10, 0),
      baseSnapshot(),
    );
    expect(result).toEqual({ withinWindow: false, reason: "off-day" });
  });

  it("workStart/workEnd inválidos (jornada não configurada de verdade) → withinWindow true (não interfere, mesma regra de isWithinWorkWindow)", () => {
    const snapshot = baseSnapshot({
      workStart: "not-a-time",
      workEnd: "18:00",
    });
    const result = evaluateScheduleWindow(spInstant(...MONDAY, 3, 0), snapshot);
    expect(result).toEqual({ withinWindow: true, reason: null });
  });

  it("timezone diferente do servidor: mesmo instante avaliado corretamente independente do TZ do processo/container", () => {
    const snapshot = baseSnapshot(); // America/Sao_Paulo, 08:00-17:30
    const insideInstant = spInstant(...MONDAY, 10, 0); // 10:00 em SP
    const outsideInstant = spInstant(...MONDAY, 19, 0); // 19:00 em SP

    const originalTz = process.env.TZ;
    try {
      // Fuso oposto extremo (UTC+14) — se a função dependesse do TZ do
      // processo em vez de `snapshot.timezone` via Intl, o resultado mudaria.
      process.env.TZ = "Pacific/Kiritimati";
      expect(evaluateScheduleWindow(insideInstant, snapshot).withinWindow).toBe(
        true,
      );
      expect(evaluateScheduleWindow(outsideInstant, snapshot)).toEqual({
        withinWindow: false,
        reason: "after-end",
      });
    } finally {
      process.env.TZ = originalTz;
    }
  });
});

describe("todayDateOnlyUtc — corte 'antes de hoje' pra tarefa/planejamento atrasado", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. às 23:50 BRT (ainda dia 10), 'hoje' é 10/03 — codificado como UTC-meia-noite de 10/03, igual dueDate", () => {
    // "agora" = 2026-03-10 23:50 BRT = 2026-03-11T02:50:00Z
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-11T02:50:00.000Z"));

    const result = todayDateOnlyUtc(SP_TZ);

    // Sem a correção de fuso na PARTE "qual dia é hoje", um host em UTC leria
    // "hoje" como 11/03 (1 dia adiantado do BRT real nesse instante).
    expect(result.toISOString()).toBe("2026-03-10T00:00:00.000Z");
  });

  it("2. logo após a virada (00:05 BRT) já é o novo dia", () => {
    // "agora" = 2026-03-11 00:05 BRT = 2026-03-11T03:05:00Z
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-11T03:05:00.000Z"));

    const result = todayDateOnlyUtc(SP_TZ);

    expect(result.toISOString()).toBe("2026-03-11T00:00:00.000Z");
  });

  it("3. independe do TZ do processo/container (mesmo instante, TZ do host mudado, mesmo resultado)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-11T02:50:00.000Z")); // 23:50 BRT (10/03)

    const originalTz = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      expect(todayDateOnlyUtc(SP_TZ).toISOString()).toBe(
        "2026-03-10T00:00:00.000Z",
      );

      process.env.TZ = "Pacific/Kiritimati"; // UTC+14, extremo oposto
      expect(todayDateOnlyUtc(SP_TZ).toISOString()).toBe(
        "2026-03-10T00:00:00.000Z",
      );
    } finally {
      process.env.TZ = originalTz;
    }
  });

  it("4. tarefa com prazo HOJE não é atrasada; prazo ONTEM já é (mesma convenção UTC-pura de dueDate)", () => {
    // "agora" = 2026-03-10 22:00 BRT — perto da meia-noite, o caso que
    // motivou o bug (host em UTC já estaria em 11/03 nesse instante).
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-11T01:00:00.000Z"));

    const cutoff = todayDateOnlyUtc(SP_TZ).getTime();
    const dueToday = new Date("2026-03-10T00:00:00.000Z").getTime(); // dueDate "pura", meia-noite UTC
    const dueYesterday = new Date("2026-03-09T00:00:00.000Z").getTime();

    expect(dueToday < cutoff).toBe(false); // hoje não é "antes de hoje"
    expect(dueYesterday < cutoff).toBe(true); // ontem é
  });

  it("5. um host em BRT (fuso deste próprio processo, ver dev sandbox) não introduz o offset de 3h que 'zonedTimeToUtc(0h)' introduziria", () => {
    // Regressão específica: uma implementação ingênua que devolvesse meia-
    // noite BRT COMO INSTANTE (zonedTimeToUtc(y,m,d,0,tz) = 03:00Z) marcaria
    // uma tarefa com prazo HOJE como atrasada o dia inteiro, mesmo sem
    // qualquer confusão de "qual dia é hoje".
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T15:00:00.000Z")); // meio da tarde BRT, sem ambiguidade de dia

    const cutoff = todayDateOnlyUtc(SP_TZ);
    const dueToday = new Date("2026-03-10T00:00:00.000Z");

    expect(cutoff.toISOString()).toBe("2026-03-10T00:00:00.000Z");
    expect(dueToday.getTime() < cutoff.getTime()).toBe(false);
  });
});

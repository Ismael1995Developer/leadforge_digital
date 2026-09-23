/**
 * O snapshot dos termos do encaminhamento.
 *
 * O que se vigia: o vencimento é calculado com as horas ÚTEIS do espaço no
 * instante da emissão; o resultado não muda depois de tirado; e a ausência de
 * 2º aprovador é um estado válido, distinto de "snapshot não foi tirado".
 */

import { describe, expect, it } from "vitest";
import { approvalDeadline, isWithinBusinessHours } from "./approval-deadline";
import {
  snapshotApprovalTerms,
  type ApprovalTermsSource,
} from "./approval-snapshot";

const SP = "America/Sao_Paulo";

function config(over: Partial<ApprovalTermsSource> = {}): ApprovalTermsSource {
  return {
    responseDeadlineHours: 48,
    secondaryEmail: "Secundario@Cliente.test",
    countBusinessHoursOnly: true,
    businessDays: [1, 2, 3, 4, 5],
    businessStart: "08:00",
    businessEnd: "18:00",
    timezone: SP,
    ...over,
  };
}

// Quinta-feira, 10:00 em São Paulo.
const QUINTA_10H = new Date("2026-09-17T13:00:00.000Z");

describe("o que é congelado", () => {
  it("prazo, regime de contagem, 2º aprovador e o vencimento já calculado", () => {
    const snap = snapshotApprovalTerms(config(), QUINTA_10H);

    expect(snap.responseHours).toBe(48);
    expect(snap.businessHoursOnly).toBe(true);
    expect(snap.secondaryEmail).toBe("secundario@cliente.test");
    expect(snap.takenAt.toISOString()).toBe(QUINTA_10H.toISOString());
    expect(snap.dueAt).not.toBeNull();
  });

  it("o vencimento é o cálculo em horas ÚTEIS do espaço — e cai dentro do expediente", () => {
    const snap = snapshotApprovalTerms(config(), QUINTA_10H);
    const esperado = approvalDeadline(QUINTA_10H, 48, {
      businessDays: [1, 2, 3, 4, 5],
      businessStart: "08:00",
      businessEnd: "18:00",
      timezone: SP,
      countBusinessHoursOnly: true,
    });

    expect(snap.dueAt?.toISOString()).toBe(esperado.toISOString());
    // 48h ÚTEIS passam de 48h corridas: fim de semana no meio.
    expect(snap.dueAt!.getTime()).toBeGreaterThan(
      QUINTA_10H.getTime() + 48 * 3_600_000,
    );
  });

  it("o fim de semana não conta: pedido de sexta à tarde não vence no domingo", () => {
    const sexta16h = new Date("2026-09-18T19:00:00.000Z");
    const snap = snapshotApprovalTerms(config(), sexta16h);

    const domingo = new Date("2026-09-20T19:00:00.000Z");
    expect(snap.dueAt!.getTime()).toBeGreaterThan(domingo.getTime());
    // E o vencimento cai num dia útil.
    const dia = new Intl.DateTimeFormat("en-US", {
      timeZone: SP,
      weekday: "short",
    }).format(snap.dueAt!);
    expect(["Sat", "Sun"]).not.toContain(dia);
    expect(
      isWithinBusinessHours(new Date(snap.dueAt!.getTime() - 60_000), {
        businessDays: [1, 2, 3, 4, 5],
        businessStart: "08:00",
        businessEnd: "18:00",
        timezone: SP,
        countBusinessHoursOnly: true,
      }),
    ).toBe(true);
  });

  it("em horas CORRIDAS, é soma direta", () => {
    const snap = snapshotApprovalTerms(
      config({ countBusinessHoursOnly: false }),
      QUINTA_10H,
    );
    expect(snap.businessHoursOnly).toBe(false);
    expect(snap.dueAt!.getTime()).toBe(QUINTA_10H.getTime() + 48 * 3_600_000);
  });

  it("o prazo escolhido entra no cálculo", () => {
    const curto = snapshotApprovalTerms(
      config({ responseDeadlineHours: 2 }),
      QUINTA_10H,
    );
    const longo = snapshotApprovalTerms(
      config({ responseDeadlineHours: 200 }),
      QUINTA_10H,
    );
    expect(curto.dueAt!.getTime()).toBeLessThan(longo.dueAt!.getTime());
  });
});

describe("sem 2º aprovador — escolha válida, não erro", () => {
  it.each([null, "", "   "])(
    "secundário %j: sem vencimento a vigiar",
    (valor) => {
      const snap = snapshotApprovalTerms(
        config({ secondaryEmail: valor }),
        QUINTA_10H,
      );

      expect(snap.secondaryEmail).toBeNull();
      expect(snap.dueAt).toBeNull();
      // O snapshot FOI tirado: é o que distingue este pedido de um legado.
      expect(snap.takenAt).toBeInstanceOf(Date);
      expect(snap.responseHours).toBe(48);
    },
  );
});

describe("imutabilidade dentro do processo", () => {
  it("o objeto devolvido é congelado", () => {
    const snap = snapshotApprovalTerms(config(), QUINTA_10H);

    expect(Object.isFrozen(snap)).toBe(true);
    expect(() => {
      (snap as { responseHours: number }).responseHours = 1;
    }).toThrow();
    expect(() => {
      (snap as { secondaryEmail: string | null }).secondaryEmail =
        "outro@x.test";
    }).toThrow();
    expect(snap.responseHours).toBe(48);
  });

  it("mudar a configuração ou o relógio DEPOIS não altera o snapshot", () => {
    const cfg = config();
    const relogio = new Date(QUINTA_10H.getTime());
    const snap = snapshotApprovalTerms(cfg, relogio);
    const antes = JSON.stringify(snap);

    cfg.responseDeadlineHours = 720;
    cfg.secondaryEmail = "outro@x.test";
    cfg.businessDays.push(0, 6);
    cfg.businessStart = "00:00";
    relogio.setFullYear(2030);

    expect(JSON.stringify(snap)).toBe(antes);
  });

  it("não altera o que recebeu", () => {
    const cfg = config();
    const copia = JSON.parse(JSON.stringify(cfg));
    snapshotApprovalTerms(cfg, QUINTA_10H);
    expect(cfg).toEqual(copia);
  });

  it("é determinístico: mesma entrada, mesmo snapshot", () => {
    const a = snapshotApprovalTerms(config(), QUINTA_10H);
    const b = snapshotApprovalTerms(config(), QUINTA_10H);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("a janela do espaço no instante da emissão", () => {
  it("expediente diferente dá vencimento diferente — e só vale o do momento", () => {
    const integral = snapshotApprovalTerms(config(), QUINTA_10H);
    const meioTurno = snapshotApprovalTerms(
      config({ businessStart: "08:00", businessEnd: "12:00" }),
      QUINTA_10H,
    );
    // Menos horas úteis por dia: as mesmas 48h demoram mais.
    expect(meioTurno.dueAt!.getTime()).toBeGreaterThan(
      integral.dueAt!.getTime(),
    );
  });

  it("dias úteis sem nenhum dia cai para horas corridas — o vencimento existe", () => {
    const snap = snapshotApprovalTerms(
      config({ businessDays: [] }),
      QUINTA_10H,
    );
    expect(snap.dueAt!.getTime()).toBe(QUINTA_10H.getTime() + 48 * 3_600_000);
  });
});

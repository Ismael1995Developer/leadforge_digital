import { describe, expect, it } from "vitest";
import { buildLinkWindows, type LinkRowEvidence } from "./bolten-link-history";
import {
  computeBoltenAccruals,
  monthOfCompetence,
  type AccrualToolInput,
  type AccrualWindow,
} from "./bolten-cost-accrual";

const TZ = "America/Sao_Paulo";
const at = (iso: string) => new Date(iso);
const row = (overrides: Partial<LinkRowEvidence> = {}): LinkRowEvidence => ({
  externalId: "p1",
  createdAt: at("2026-08-01T12:00:00Z"),
  deletedAt: null,
  ...overrides,
});

const AI: AccrualToolInput = {
  externalAddonId: "addon-ai",
  featureKey: "bolten.ai_agent",
  commercialName: "Agente de IA",
  billingMode: "PER_CLIENT_MONTHLY",
  unitCostBRL: 60,
};

function accrue(
  windows: ReturnType<typeof buildLinkWindows>,
  off: AccrualWindow[] = [],
) {
  const [line] = computeBoltenAccruals({
    month: monthOfCompetence("2026-10"),
    timeZone: TZ,
    tools: [AI],
    entitlements: [
      {
        clientId: "c1",
        clientName: "Cliente",
        featureKey: "bolten.ai_agent",
        quantity: 1,
        startedAt: at("2026-01-01T12:00:00Z"),
        endedAt: null,
      },
    ],
    linkWindowsByClient: new Map([["c1", windows]]),
    offWindowsByClient: new Map([["c1", off]]),
  });
  return line;
}

describe("buildLinkWindows", () => {
  it("link → unlink → relink gera duas janelas e o intervalo sem vínculo fica de fora", () => {
    const windows = buildLinkWindows(
      [
        {
          kind: "LINKED",
          externalId: "p1",
          occurredAt: at("2026-10-01T12:00:00Z"),
        },
        {
          kind: "UNLINKED",
          externalId: "p1",
          occurredAt: at("2026-10-10T12:00:00Z"),
        },
        {
          kind: "LINKED",
          externalId: "p1",
          occurredAt: at("2026-10-20T12:00:00Z"),
        },
      ],
      row(),
    );
    const event = windows.filter((w) => !w.estimated);
    expect(event).toHaveLength(2);
    expect(event[0].endedAt?.toISOString()).toBe("2026-10-10T12:00:00.000Z");
    expect(event[1].endedAt).toBeNull();
    // Dias 10..19 não contam.
    expect(accrue(windows)).toMatchObject({ activeDays: 21, offDays: 0 });
  });

  it("troca de projeto: UNLINKED(A)+LINKED(B) no mesmo instante, cada janela com seu projeto", () => {
    const windows = buildLinkWindows(
      [
        {
          kind: "LINKED",
          externalId: "A",
          occurredAt: at("2026-09-01T12:00:00Z"),
        },
        // Ordem invertida de propósito: UNLINKED vem antes de LINKED no empate.
        {
          kind: "LINKED",
          externalId: "B",
          occurredAt: at("2026-10-10T12:00:00Z"),
        },
        {
          kind: "UNLINKED",
          externalId: "A",
          occurredAt: at("2026-10-10T12:00:00Z"),
        },
      ],
      row(),
    );
    const eventWindows = windows.filter((w) => !w.estimated);
    expect(eventWindows.map((w) => w.projectId).sort()).toEqual(["A", "B"]);

    // OFF do projeto A (de 5/10 em diante) não desliga o B.
    const line = accrue(windows, [
      {
        startedAt: at("2026-10-05T15:00:00Z"),
        endedAt: null,
        projectId: "A",
      },
    ]);
    expect(line).toMatchObject({ activeDays: 26, offDays: 5 });
  });

  it("OFF sem projeto informado vale para qualquer vínculo (dado antigo)", () => {
    const windows = buildLinkWindows(
      [
        {
          kind: "LINKED",
          externalId: "A",
          occurredAt: at("2026-01-01T12:00:00Z"),
        },
      ],
      row(),
    );
    const line = accrue(windows, [
      { startedAt: at("2026-10-26T15:00:00Z"), endedAt: null },
    ]);
    expect(line).toMatchObject({ activeDays: 25, offDays: 6 });
  });

  it("sem evento nenhum: a própria linha, estimada", () => {
    const windows = buildLinkWindows([], row());
    expect(windows).toEqual([
      {
        startedAt: at("2026-08-01T12:00:00Z"),
        endedAt: null,
        projectId: "p1",
        estimated: true,
      },
    ]);
    expect(accrue(windows)).toMatchObject({
      activeDays: 31,
      linkEstimated: true,
    });
  });

  it("sem evento e sem linha: nenhum vínculo (nada é inventado)", () => {
    expect(buildLinkWindows([], null)).toEqual([]);
  });

  it("UNLINKED sem LINKED anterior: antes do histórico, estimado desde a criação da linha", () => {
    const windows = buildLinkWindows(
      [
        {
          kind: "UNLINKED",
          externalId: "p1",
          occurredAt: at("2026-10-11T12:00:00Z"),
        },
      ],
      row({ deletedAt: at("2026-10-11T12:00:00Z") }),
    );
    expect(windows).toEqual([
      {
        startedAt: at("2026-08-01T12:00:00Z"),
        endedAt: at("2026-10-11T12:00:00Z"),
        projectId: "p1",
        estimated: true,
      },
    ]);
  });

  it("estimado só marca o mês quando nenhum evento sustenta o dia contado", () => {
    const windows = buildLinkWindows(
      [
        {
          kind: "LINKED",
          externalId: "p1",
          occurredAt: at("2026-10-01T12:00:00Z"),
        },
      ],
      row(),
    );
    // Janela estimada (ago→1/10) existe, mas não toca nenhum dia de outubro.
    expect(windows.some((w) => w.estimated)).toBe(true);
    expect(accrue(windows)).toMatchObject({
      activeDays: 31,
      linkEstimated: false,
    });
  });
});

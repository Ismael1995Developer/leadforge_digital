import { describe, expect, it } from "vitest";
import {
  elapsedMinutes,
  isSlaBreached,
  slaOnInbound,
  slaOnOutbound,
} from "./sla";

const settings = {
  firstResponseSlaMinutes: 30,
  resolutionSlaMinutes: 1_440,
};

describe("SLA da inbox", () => {
  it("inicia os dois relógios somente na primeira mensagem recebida", () => {
    const inbound = new Date("2026-07-29T12:00:00.000Z");
    const first = slaOnInbound({}, inbound, settings);
    expect(first.firstResponseDueAt?.toISOString()).toBe(
      "2026-07-29T12:30:00.000Z",
    );
    expect(first.resolutionDueAt?.toISOString()).toBe(
      "2026-07-30T12:00:00.000Z",
    );
    expect(
      slaOnInbound({ firstInboundAt: inbound }, inbound, settings),
    ).toEqual({});
  });

  it("registra apenas a primeira resposta posterior à entrada", () => {
    const inbound = new Date("2026-07-29T12:00:00.000Z");
    const response = new Date("2026-07-29T12:12:00.000Z");
    expect(
      slaOnOutbound({ firstInboundAt: inbound }, response).firstResponseAt,
    ).toEqual(response);
    expect(
      slaOnOutbound(
        { firstInboundAt: inbound, firstResponseAt: response },
        new Date("2026-07-29T12:20:00.000Z"),
      ),
    ).toEqual({});
  });

  it("calcula duração e violação usando o instante de conclusão", () => {
    const start = new Date("2026-07-29T12:00:00.000Z");
    const due = new Date("2026-07-29T12:30:00.000Z");
    const completed = new Date("2026-07-29T12:31:00.000Z");
    expect(elapsedMinutes(start, completed)).toBe(31);
    expect(isSlaBreached(due, completed)).toBe(true);
    expect(isSlaBreached(due, new Date("2026-07-29T12:20:00.000Z"))).toBe(
      false,
    );
  });
});

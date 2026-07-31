import { describe, expect, it } from "vitest";
import { buildProposalFollowUpSchedule } from "./follow-up";

describe("cadência de follow-up comercial", () => {
  it("cria D+1, D+3, D+7 e D+15 preservando o horário do envio", () => {
    const sentAt = new Date("2026-07-29T15:30:00.000Z");
    const schedule = buildProposalFollowUpSchedule(sentAt);
    expect(schedule.map((item) => item.daysAfter)).toEqual([1, 3, 7, 15]);
    expect(schedule.map((item) => item.dueAt.toISOString())).toEqual([
      "2026-07-30T15:30:00.000Z",
      "2026-08-01T15:30:00.000Z",
      "2026-08-05T15:30:00.000Z",
      "2026-08-13T15:30:00.000Z",
    ]);
    expect(schedule[3]?.label).toContain("nutrição");
  });
});

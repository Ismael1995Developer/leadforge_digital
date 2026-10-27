import { describe, expect, it } from "vitest";
import { awaitingCloseFromExcluded } from "./HoursGoalsStrip";

describe("awaitingCloseFromExcluded", () => {
  it("soma só TICKET_NOT_CLOSED", () => {
    expect(
      awaitingCloseFromExcluded([
        { reason: "TICKET_NOT_CLOSED", seconds: 3600 },
        { reason: "FIXED_PRICE", seconds: 7200 },
        { reason: "TICKET_NOT_CLOSED", seconds: 600 },
      ]),
    ).toBe(4200);
  });
});

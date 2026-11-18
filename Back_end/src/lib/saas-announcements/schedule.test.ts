import { describe, expect, it } from "vitest";
import { scheduleState } from "./schedule";

const now = new Date("2026-11-18T13:00:00.000Z");

describe("scheduleState (Bug-036)", () => {
  it("sem datas está no ar", () => {
    expect(scheduleState({ startsAt: null, endsAt: null }, now)).toBe("LIVE");
  });

  it("início no futuro é agendado", () => {
    expect(
      scheduleState(
        { startsAt: "2026-11-19T09:00:00.000Z", endsAt: null },
        now,
      ),
    ).toBe("SCHEDULED");
  });

  it("fim no passado é encerrado", () => {
    expect(
      scheduleState(
        { startsAt: null, endsAt: new Date("2026-11-18T12:59:00Z") },
        now,
      ),
    ).toBe("ENDED");
  });

  it("início inclusivo e fim exclusivo", () => {
    expect(scheduleState({ startsAt: now, endsAt: null }, now)).toBe("LIVE");
    expect(scheduleState({ startsAt: null, endsAt: now }, now)).toBe("ENDED");
  });

  it("dentro da janela está no ar", () => {
    expect(
      scheduleState(
        { startsAt: "2026-11-18T00:00:00Z", endsAt: "2026-11-30T23:59:00Z" },
        now,
      ),
    ).toBe("LIVE");
  });
});

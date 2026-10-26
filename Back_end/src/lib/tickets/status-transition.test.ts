import { describe, expect, it } from "vitest";
import {
  patchStatusWhenExecutionReleased,
  TICKET_STATUSES_BEFORE_ATTENDANCE,
  TICKET_STATUS_LABELS,
} from "./types";

describe("patchStatusWhenExecutionReleased", () => {
  it("OPEN → IN_QUEUE", () => {
    expect(patchStatusWhenExecutionReleased("OPEN")).toEqual({
      status: "IN_QUEUE",
    });
  });

  it.each([
    "IN_QUEUE",
    "IN_PROGRESS",
    "WAITING",
    "RESOLVED",
    "CLOSED",
    "CANCELLED",
  ] as const)("não regride a partir de %s", (status) => {
    expect(patchStatusWhenExecutionReleased(status)).toBeNull();
  });
});

describe("labels e atendimento", () => {
  it("IN_QUEUE = Em andamento; IN_PROGRESS = Em atendimento", () => {
    expect(TICKET_STATUS_LABELS.IN_QUEUE).toBe("Em andamento");
    expect(TICKET_STATUS_LABELS.IN_PROGRESS).toBe("Em atendimento");
  });

  it("Play HUMAN promove OPEN e IN_QUEUE", () => {
    expect(TICKET_STATUSES_BEFORE_ATTENDANCE).toEqual(["OPEN", "IN_QUEUE"]);
  });
});

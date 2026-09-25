import { describe, expect, it } from "vitest";
import {
  allTicketTasksAllowClose,
  isTicketResolvedStatus,
  taskBlocksTicketClose,
} from "./task-closure";

const DONE = ["DONE"] as const;

describe("task-closure", () => {
  it("DONE e CANCELLED não bloqueiam; demais bloqueiam", () => {
    expect(taskBlocksTicketClose("DONE", DONE)).toBe(false);
    expect(taskBlocksTicketClose("CANCELLED", DONE)).toBe(false);
    expect(taskBlocksTicketClose("TODO", DONE)).toBe(true);
    expect(taskBlocksTicketClose("IN_PROGRESS", DONE)).toBe(true);
  });

  it("lista vazia permite fechar; uma aberta bloqueia", () => {
    expect(allTicketTasksAllowClose([], DONE)).toBe(true);
    expect(
      allTicketTasksAllowClose(
        [{ status: "DONE" }, { status: "CANCELLED" }],
        DONE,
      ),
    ).toBe(true);
    expect(
      allTicketTasksAllowClose(
        [{ status: "DONE" }, { status: "IN_PROGRESS" }],
        DONE,
      ),
    ).toBe(false);
  });

  it("RESOLVED/CLOSED são status de fechamento", () => {
    expect(isTicketResolvedStatus("RESOLVED")).toBe(true);
    expect(isTicketResolvedStatus("CLOSED")).toBe(true);
    expect(isTicketResolvedStatus("OPEN")).toBe(false);
    expect(isTicketResolvedStatus("CANCELLED")).toBe(false);
  });
});

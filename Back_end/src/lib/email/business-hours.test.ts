/**
 * Gate de horário comercial + fila — testes unitários (calendário puro + política).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isBusinessMoment,
  nextBusinessInstant,
  type BusinessWindow,
  type CalendarException,
} from "@backend/lib/tickets/business-calendar";
import { isWithinBusinessHours, nextBusinessOpening } from "./business-hours";
import {
  resolveDeliveryPolicy,
  isBusinessHoursGated,
  EMAIL_EVENTS,
  EMAIL_EVENT_KEYS,
} from "./events";

const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5], // seg–sex
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

describe("resolveDeliveryPolicy", () => {
  it("externos sem declaração → BUSINESS_HOURS_ONLY", () => {
    expect(resolveDeliveryPolicy("client.welcome")).toBe("BUSINESS_HOURS_ONLY");
    expect(resolveDeliveryPolicy("billing.charge_issued")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
    expect(resolveDeliveryPolicy("ticket.queue_entered")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
    expect(resolveDeliveryPolicy("ticket.execution_completed")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
    expect(resolveDeliveryPolicy("ticket.closure_confirmation_requested")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
    expect(resolveDeliveryPolicy("ticket.completed")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
    expect(resolveDeliveryPolicy("project.created")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
  });

  it("IMMEDIATE_ALLOWED só com declaração explícita", () => {
    expect(resolveDeliveryPolicy("ticket.approval_requested")).toBe(
      "IMMEDIATE_ALLOWED",
    );
    expect(resolveDeliveryPolicy("ticket.approval_escalated")).toBe(
      "IMMEDIATE_ALLOWED",
    );
    expect(resolveDeliveryPolicy("project.planning_approval_requested")).toBe(
      "IMMEDIATE_ALLOWED",
    );
    expect(isBusinessHoursGated("ticket.approval_requested")).toBe(false);
  });

  it("internos → INTERNAL_UNRESTRICTED", () => {
    expect(resolveDeliveryPolicy("ticket.opened")).toBe(
      "INTERNAL_UNRESTRICTED",
    );
    expect(isBusinessHoursGated("ticket.opened")).toBe(false);
    expect(isBusinessHoursGated("ticket.contested")).toBe(false);
  });

  it("evento comum não se auto-marca como exceção pelo nome", () => {
    for (const key of EMAIL_EVENT_KEYS) {
      const meta = EMAIL_EVENTS[key];
      if (meta.deliveryPolicy === "IMMEDIATE_ALLOWED") {
        expect(
          key === "ticket.approval_requested" ||
            key === "ticket.approval_escalated" ||
            key === "project.planning_approval_requested",
        ).toBe(true);
      }
    }
  });
});

describe("calendário comercial (fonte tickets/business-calendar)", () => {
  it("dentro do expediente → open", () => {
    // Segunda 10:00 America/Sao_Paulo = 13:00 UTC
    const mon10 = new Date("2026-09-28T13:00:00.000Z");
    expect(isBusinessMoment(mon10, WINDOW, [])).toBe(true);
    expect(
      isWithinBusinessHours(mon10, { window: WINDOW, exceptions: [] }),
    ).toBe(true);
  });

  it("sexta à noite → próxima segunda 08:00", () => {
    // Sexta 22:00 America/Sao_Paulo = sábado 01:00 UTC
    const fri22 = new Date("2026-09-26T01:00:00.000Z");
    expect(isBusinessMoment(fri22, WINDOW, [])).toBe(false);
    const next = nextBusinessInstant(fri22, WINDOW, []);
    // Segunda 08:00 BRT = 11:00 UTC
    expect(next.toISOString()).toBe("2026-09-28T11:00:00.000Z");
  });

  it("segunda feriado → pula para terça 08:00", () => {
    const exceptions: CalendarException[] = [
      { date: "2026-09-28", kind: "CLOSED" },
    ];
    const fri22 = new Date("2026-09-26T01:00:00.000Z");
    const next = nextBusinessOpening(fri22, {
      window: WINDOW,
      exceptions,
    });
    // Terça 08:00 BRT = 11:00 UTC
    expect(next.toISOString()).toBe("2026-09-29T11:00:00.000Z");
  });

  it("respeita timezone America/Sao_Paulo (não servidor)", () => {
    // 07:30 BRT segunda = ainda fechado; 08:00 aberto
    const before = new Date("2026-09-28T10:30:00.000Z"); // 07:30 BRT
    const open = new Date("2026-09-28T11:00:00.000Z"); // 08:00 BRT
    expect(isBusinessMoment(before, WINDOW, [])).toBe(false);
    expect(isBusinessMoment(open, WINDOW, [])).toBe(true);
  });
});

describe("sendAutomaticEmail — gate (mocked)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("fora do expediente → QUEUED sem SMTP", async () => {
    vi.doMock("./business-hours", async () => {
      const actual =
        await vi.importActual<typeof import("./business-hours")>(
          "./business-hours",
        );
      return {
        ...actual,
        evaluateBusinessHours: vi.fn(async () => ({
          open: false,
          nextOpening: new Date("2026-09-28T11:00:00.000Z"),
          timezone: "America/Sao_Paulo",
        })),
      };
    });
    vi.doMock("./delivery-queue", () => ({
      enqueueEmailDelivery: vi.fn(async () => ({
        id: "q1",
        created: true,
        status: "WAITING",
      })),
    }));
    const sendEmail = vi.fn();
    vi.doMock("./sender", () => ({ sendEmail }));

    const { sendAutomaticEmail } = await import("./automatic-delivery");
    const outcome = await sendAutomaticEmail({
      eventKey: "client.welcome",
      tenantId: "leadforge",
      space: "marketing",
      idempotencyKey: "client.welcome:c1",
      to: "a@cliente.test",
      subject: "Oi",
      html: "<p>oi</p>",
      now: new Date("2026-09-25T01:00:00.000Z"),
    });

    expect(outcome.kind).toBe("QUEUED");
    if (outcome.kind === "QUEUED") {
      expect(outcome.scheduledFor).toBe("2026-09-28T11:00:00.000Z");
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("IMMEDIATE_ALLOWED fora do expediente → SMTP direto", async () => {
    vi.doMock("./business-hours", async () => {
      const actual =
        await vi.importActual<typeof import("./business-hours")>(
          "./business-hours",
        );
      return {
        ...actual,
        evaluateBusinessHours: vi.fn(async () => ({
          open: false,
          nextOpening: new Date("2026-09-28T11:00:00.000Z"),
          timezone: "America/Sao_Paulo",
        })),
      };
    });
    const enqueue = vi.fn();
    vi.doMock("./delivery-queue", () => ({
      enqueueEmailDelivery: enqueue,
    }));
    const sendEmail = vi.fn(async () => ({
      success: true,
      messageId: "m1",
    }));
    vi.doMock("./sender", () => ({ sendEmail }));
    vi.doMock("./resolve-dispatch", () => ({
      resolveEmailDispatch: vi.fn(async () => ({
        cc: [],
        senderProfile: "SUPPORT",
      })),
    }));

    const { sendAutomaticEmail } = await import("./automatic-delivery");
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.approval_requested",
      tenantId: "leadforge",
      space: "myfamily",
      idempotencyKey: "ticket.approval_requested:t1",
      to: "aprovador@x.test",
      subject: "Aprovar",
      html: "<p>link</p>",
      now: new Date("2026-09-25T01:00:00.000Z"),
    });

    expect(outcome.kind).toBe("SENT");
    expect(enqueue).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledOnce();
  });
});

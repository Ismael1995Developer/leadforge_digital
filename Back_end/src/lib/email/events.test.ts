import { describe, expect, it } from "vitest";
import {
  EMAIL_EVENT_KEYS,
  EMAIL_EVENTS,
  getEventSenderProfileLabel,
  isCcDispatchSupported,
  isConfigurableEmailEvent,
  isEmailEventKey,
  listEmailEventsByGroup,
  parseEmailEventKey,
  resolveDeliveryPolicy,
} from "./events";
import {
  isEmailSenderProfile,
  listSenderProfileLabels,
  parseEmailSenderProfile,
  resolveSenderAliasAddress,
  formatSenderFromHeader,
  sanitizeFromDisplayName,
  EMAIL_SENDER_PROFILES,
  EMAIL_SENDER_PROFILE_DISPLAY_NAMES,
} from "./sender-profile";
import { getSpace, SPACE_IDS } from "@backend/lib/spaces/config";

describe("clientScope por Space", () => {
  it("valores aprovados na 4A/4B", () => {
    expect(getSpace("marketing").clientScope).toBe("MULTI_CLIENT");
    expect(getSpace("solar").clientScope).toBe("MULTI_CLIENT");
    expect(getSpace("myfamily").clientScope).toBe("DEDICATED_CLIENT");
    expect(getSpace("particular").clientScope).toBe("NONE");
  });

  it("todo SpaceId tem clientScope explícito", () => {
    for (const id of SPACE_IDS) {
      expect(getSpace(id).clientScope).toBeTruthy();
    }
  });
});

describe("EMAIL_EVENTS metadata 4B", () => {
  it("ticket.opened: SUPPORT + SAFE_CC + replyTo solicitante", () => {
    const m = EMAIL_EVENTS["ticket.opened"];
    expect(m.defaultSenderProfile).toBe("SUPPORT");
    expect(m.ccClass).toBe("SAFE_CC");
    expect(m.replyToDescription).toBe("Solicitante");
    expect(isCcDispatchSupported("ticket.opened")).toBe(true);
    expect(getEventSenderProfileLabel("ticket.opened")).toBe("Suporte");
  });

  it("aprovação com token é NO_CC + IMMEDIATE_ALLOWED", () => {
    expect(EMAIL_EVENTS["ticket.approval_requested"].ccClass).toBe("NO_CC");
    expect(EMAIL_EVENTS["ticket.approval_escalated"].ccClass).toBe("NO_CC");
    expect(EMAIL_EVENTS["ticket.approval_requested"].deliveryPolicy).toBe(
      "IMMEDIATE_ALLOWED",
    );
    expect(EMAIL_EVENTS["ticket.approval_escalated"].deliveryPolicy).toBe(
      "IMMEDIATE_ALLOWED",
    );
    expect(
      EMAIL_EVENTS["project.planning_approval_requested"].deliveryPolicy,
    ).toBe("IMMEDIATE_ALLOWED");
    expect(isCcDispatchSupported("ticket.approval_requested")).toBe(false);
    expect(isCcDispatchSupported("ticket.approval_escalated")).toBe(false);
    expect(isCcDispatchSupported("ticket.approval_requester_copy")).toBe(true);
  });

  it("RESERVED sempre NO_CC", () => {
    for (const key of EMAIL_EVENT_KEYS) {
      if (EMAIL_EVENTS[key].status === "RESERVED") {
        expect(EMAIL_EVENTS[key].ccClass).toBe("NO_CC");
        expect(isCcDispatchSupported(key)).toBe(false);
      }
    }
  });

  it("eventos SAFE_CC integrados", () => {
    const safe = [
      "ticket.opened",
      "ticket.queue_entered",
      "ticket.execution_started",
      "ticket.contested",
      "ticket.approval_requester_copy",
      "ticket.decision_approved",
      "ticket.decision_rejected",
      "ticket.decision_deferred",
      "ticket.priority_changed",
      "billing.charge_issued",
      "crm.deal_manual",
      "client.welcome",
    ] as const;
    for (const key of safe) {
      expect(EMAIL_EVENTS[key].ccClass).toBe("SAFE_CC");
      expect(EMAIL_EVENTS[key].defaultSenderProfile).toBeTruthy();
      expect(isCcDispatchSupported(key)).toBe(true);
    }
  });

  it("encerramento 2D: e-mails com token ao solicitante são NO_CC", () => {
    for (const key of [
      "ticket.closure_confirmation_requested",
      "ticket.completed",
    ] as const) {
      expect(EMAIL_EVENTS[key].status).toBe("AVAILABLE");
      expect(EMAIL_EVENTS[key].ccClass).toBe("NO_CC");
      expect(EMAIL_EVENTS[key].defaultSenderProfile).toBe("UPDATES");
      expect(isCcDispatchSupported(key)).toBe(false);
    }
    expect(EMAIL_EVENTS["ticket.execution_completed"].status).toBe("RESERVED");
  });

  it("comunicação manual 2E: disponível, NO_CC, sem override e no horário comercial", () => {
    const m = EMAIL_EVENTS["ticket.client_response"];
    expect(m.status).toBe("AVAILABLE");
    expect(m.ccClass).toBe("NO_CC");
    expect(m.templateCapability).toBe("SYSTEM_ONLY");
    expect(isCcDispatchSupported("ticket.client_response")).toBe(false);
    expect(resolveDeliveryPolicy("ticket.client_response")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
  });

  it("relatório mensal: FINANCE, SAFE_CC, sem override e no horário comercial", () => {
    const m = EMAIL_EVENTS["billing.monthly_statement"];
    expect(m.status).toBe("AVAILABLE");
    expect(m.defaultSenderProfile).toBe("FINANCE");
    expect(m.ccClass).toBe("SAFE_CC");
    expect(m.templateCapability).toBe("SYSTEM_ONLY");
    expect(isCcDispatchSupported("billing.monthly_statement")).toBe(true);
    expect(resolveDeliveryPolicy("billing.monthly_statement")).toBe(
      "BUSINESS_HOURS_ONLY",
    );
  });

  it("comerciais Etapa 7: profiles e NO_CC onde há poder de ação", () => {
    expect(EMAIL_EVENTS["proposal.sent"].defaultSenderProfile).toBe(
      "PROPOSALS",
    );
    expect(EMAIL_EVENTS["proposal.sent"].ccClass).toBe("NO_CC");
    expect(isCcDispatchSupported("proposal.sent")).toBe(false);

    expect(EMAIL_EVENTS["contract.sent"].defaultSenderProfile).toBe(
      "PROPOSALS",
    );
    expect(EMAIL_EVENTS["contract.sent"].ccClass).toBe("NO_CC");
    expect(isCcDispatchSupported("contract.sent")).toBe(false);

    expect(EMAIL_EVENTS["billing.charge_issued"].defaultSenderProfile).toBe(
      "FINANCE",
    );
    expect(EMAIL_EVENTS["billing.charge_issued"].ccClass).toBe("SAFE_CC");

    expect(EMAIL_EVENTS["crm.deal_manual"].defaultSenderProfile).toBe(
      "CONTACT",
    );
    expect(EMAIL_EVENTS["crm.deal_manual"].ccClass).toBe("SAFE_CC");

    expect(EMAIL_EVENTS["client.welcome"].defaultSenderProfile).toBe("CONTACT");
    expect(EMAIL_EVENTS["client.welcome"].ccClass).toBe("SAFE_CC");
  });

  it("toda chave tem senderProfile e ccClass", () => {
    for (const key of EMAIL_EVENT_KEYS) {
      expect(EMAIL_EVENTS[key].defaultSenderProfile).toBeTruthy();
      expect(["SAFE_CC", "NO_CC"]).toContain(EMAIL_EVENTS[key].ccClass);
    }
    const grouped = listEmailEventsByGroup().flatMap((g) => g.events);
    expect(grouped).toHaveLength(EMAIL_EVENT_KEYS.length);
  });

  it("rejeita eventKey arbitrário", () => {
    expect(isEmailEventKey("ticket.invented")).toBe(false);
    expect(parseEmailEventKey("foo.bar")).toBeNull();
    expect(isConfigurableEmailEvent("ticket.sla_at_risk")).toBe(false);
  });
});

describe("sender-profile registry", () => {
  it("rejeita profile desconhecido", () => {
    expect(isEmailSenderProfile("SPOOF")).toBe(false);
    expect(parseEmailSenderProfile("SPOOF")).toBeNull();
    expect(() => resolveSenderAliasAddress("SPOOF" as never, {})).toThrow(
      /desconhecido/i,
    );
  });

  it("fallback EMAIL_FROM quando alias ausente", () => {
    const r = resolveSenderAliasAddress("SUPPORT", {
      EMAIL_FROM: "contato@fallback.test",
    });
    expect(r.address).toBe("contato@fallback.test");
    expect(r.fromAliasEnv).toBe(false);
  });

  it("usa EMAIL_ALIAS_* quando definido para cada profile", () => {
    const env = {
      EMAIL_ALIAS_CONTACT: "contato@lf.test",
      EMAIL_ALIAS_UPDATES: "atualizacoes@lf.test",
      EMAIL_ALIAS_FINANCE: "financeiro@lf.test",
      EMAIL_ALIAS_NO_REPLY: "no-reply@lf.test",
      EMAIL_ALIAS_PROPOSALS: "propostas@lf.test",
      EMAIL_ALIAS_SUPPORT: "suporte@lf.test",
      EMAIL_FROM: "contato@fallback.test",
    };
    const expected: Record<(typeof EMAIL_SENDER_PROFILES)[number], string> = {
      CONTACT: "contato@lf.test",
      UPDATES: "atualizacoes@lf.test",
      FINANCE: "financeiro@lf.test",
      NO_REPLY: "no-reply@lf.test",
      PROPOSALS: "propostas@lf.test",
      SUPPORT: "suporte@lf.test",
    };
    for (const profile of EMAIL_SENDER_PROFILES) {
      const r = resolveSenderAliasAddress(profile, env);
      expect(r.address).toBe(expected[profile]);
      expect(r.fromAliasEnv).toBe(true);
      const formatted = formatSenderFromHeader({ profile, env });
      expect(formatted.from).toBe(
        `${EMAIL_SENDER_PROFILE_DISPLAY_NAMES[profile]} <${expected[profile]}>`,
      );
      expect(formatted.from).not.toMatch(/[\r\n]/);
    }
  });

  it("header injection no alias é rejeitado; display name é sanitizado", () => {
    expect(() =>
      resolveSenderAliasAddress("SUPPORT", {
        EMAIL_ALIAS_SUPPORT: "suporte@lf.test\r\nBcc: evil@x.test",
      }),
    ).toThrow(/inválido/i);
    expect(sanitizeFromDisplayName('LeadForge\r\nBcc: x "y"')).toBe(
      "LeadForgeBcc: x y",
    );
  });

  it("listSenderProfileLabels não vaza env/endereço", () => {
    const labels = listSenderProfileLabels();
    const blob = JSON.stringify(labels);
    expect(blob).not.toMatch(/EMAIL_ALIAS_/);
    expect(blob).not.toMatch(/@/);
    expect(labels.find((l) => l.profile === "SUPPORT")?.label).toBe("Suporte");
  });

  it("Tickets: senderProfile por eventKey (Etapa 6)", () => {
    expect(EMAIL_EVENTS["ticket.opened"].defaultSenderProfile).toBe("SUPPORT");
    expect(EMAIL_EVENTS["ticket.queue_entered"].defaultSenderProfile).toBe(
      "UPDATES",
    );
    expect(EMAIL_EVENTS["ticket.execution_started"].defaultSenderProfile).toBe(
      "UPDATES",
    );
    expect(EMAIL_EVENTS["ticket.approval_requested"].defaultSenderProfile).toBe(
      "SUPPORT",
    );
    expect(
      EMAIL_EVENTS["ticket.approval_requester_copy"].defaultSenderProfile,
    ).toBe("UPDATES");
    expect(EMAIL_EVENTS["ticket.approval_escalated"].defaultSenderProfile).toBe(
      "SUPPORT",
    );
    for (const key of [
      "ticket.decision_approved",
      "ticket.decision_rejected",
      "ticket.decision_deferred",
      "ticket.priority_changed",
    ] as const) {
      expect(EMAIL_EVENTS[key].defaultSenderProfile).toBe("UPDATES");
    }
    expect(getEventSenderProfileLabel("ticket.opened")).toBe("Suporte");
    expect(getEventSenderProfileLabel("ticket.queue_entered")).toBe(
      "Atualizações",
    );
  });
});

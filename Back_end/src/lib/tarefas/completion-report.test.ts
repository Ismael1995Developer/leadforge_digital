import { describe, expect, it } from "vitest";
import {
  COMPLETION_REPORT_MAX,
  normalizeCompletionReport,
} from "./completion-report";
import {
  renderTicketExecutionCompletedEmail,
  ticketExecutionCompletedSubject,
} from "@backend/lib/tickets/execution-completed-email";
import { buildTicketExecutionCompletedPreview } from "@backend/lib/tickets/preview-execution-completed";
import { EMAIL_EVENTS } from "@backend/lib/email/events";

describe("completionReport — normalização", () => {
  it("trim e vazio → null", () => {
    expect(normalizeCompletionReport("  ")).toBeNull();
    expect(normalizeCompletionReport(null)).toBeNull();
    expect(normalizeCompletionReport("  ok  ")).toBe("ok");
  });

  it("respeita teto de tamanho", () => {
    const long = "a".repeat(COMPLETION_REPORT_MAX + 50);
    expect(normalizeCompletionReport(long)?.length).toBe(COMPLETION_REPORT_MAX);
  });
});

describe("ticket.execution_completed — renderer", () => {
  it("registry: RESERVADO (2D) — substituído pela confirmação de conclusão", () => {
    const m = EMAIL_EVENTS["ticket.execution_completed"];
    expect(m.status).toBe("RESERVED");
    expect(m.defaultSenderProfile).toBe("UPDATES");
    expect(m.ccClass).toBe("NO_CC");
    const novo = EMAIL_EVENTS["ticket.closure_confirmation_requested"];
    expect(novo.status).toBe("AVAILABLE");
    expect(novo.ccClass).toBe("NO_CC");
    expect(m.previewSupported).toBe(true);
    expect(m.templateCapability).toBe("PREVIEW_ONLY");
  });

  it("assunto fala em resolvido", () => {
    const subject = ticketExecutionCompletedSubject({ protocol: "OS-1234" });
    expect(subject).toContain("OS-1234");
    expect(subject.toLowerCase()).toContain("resolvido");
  });

  it("escapa HTML no parecer e no título", () => {
    const { html, subject } = renderTicketExecutionCompletedEmail({
      brandName: "LeadForge",
      protocol: "OS-9",
      ticketSubject: "<script>x</script>",
      reports: [
        {
          taskTitle: "Ajuste <b>x</b>",
          completionReport: "Feito\n<script>alert(1)</script>",
          assigneeName: null,
          completedAtLabel: "25/09/2026, 10:00",
        },
      ],
    });
    expect(subject).toContain("resolvido");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<br/>");
    expect(html.toLowerCase()).toContain("resolvido");
  });

  it("preview fixture sem SMTP", () => {
    const p = buildTicketExecutionCompletedPreview("MyFamily");
    expect(p.subject).toContain("OS-1234");
    expect(p.html).toContain("Ajuste de integração");
    expect(p.html).toContain("validação do cadastro");
  });
});

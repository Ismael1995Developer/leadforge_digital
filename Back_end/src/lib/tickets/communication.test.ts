import { describe, expect, it } from "vitest";
import { BadRequestError } from "@backend/lib/api";
import {
  ASSIGNEE_PUBLIC_LABEL,
  COMMUNICATION_BODY_MAX,
  COMMUNICATION_TEMPLATES,
  communicationValues,
  getCommunicationTemplate,
  listCommunicationVariables,
  maskRecipient,
  NOT_AVAILABLE,
  renderCommunication,
  type CommunicationContext,
} from "./communication";

const CTX: CommunicationContext = {
  protocol: "MF-2026-0042",
  title: "Falha no login",
  statusLabel: "Em atendimento",
  priorityLabel: "Alta",
  requesterName: "Maria",
  assigneeName: "Ana Técnica",
  slaDueAt: new Date("2026-09-10T15:00:00Z"),
  reopenSlaDueAt: null,
  completionReport: "Ajustado o fluxo de sessão.\nCache limpo.",
  closureReasonLabel: null,
  clientName: "Acme",
  spaceName: "MyFamily",
  today: new Date("2026-09-30T12:00:00Z"),
  timeZone: "America/Sao_Paulo",
};
const LAYOUT = {
  brandName: "MyFamily",
  protocol: CTX.protocol,
  title: CTX.title,
};
const values = (over: Partial<CommunicationContext> = {}) =>
  communicationValues({ ...CTX, ...over });

describe("modelos fixos", () => {
  it("são 8, com ids únicos, e todos renderizam só com variáveis da allowlist", () => {
    expect(COMMUNICATION_TEMPLATES).toHaveLength(8);
    expect(new Set(COMMUNICATION_TEMPLATES.map((t) => t.id)).size).toBe(8);
    for (const t of COMMUNICATION_TEMPLATES) {
      const r = renderCommunication(t, values(), LAYOUT);
      expect(r.subject).not.toMatch(/\{\{|[\r\n]/);
      expect(r.text).not.toContain("{{");
    }
  });

  it("modelo desconhecido não existe", () => {
    expect(getCommunicationTemplate("../../etc")).toBeNull();
    expect(getCommunicationTemplate("parecer")?.label).toBe("Parecer técnico");
  });

  it("allowlist não inclui e-mail, token nem URL", () => {
    const keys = listCommunicationVariables().map((v) => v.key);
    expect(keys).toContain("ticket.protocol");
    expect(keys.some((k) => /email|token|url|link/i.test(k))).toBe(false);
  });
});

describe("valores", () => {
  it("o que não existe vira 'Não disponível' — nunca inventado", () => {
    const v = values({
      assigneeName: null,
      completionReport: null,
      clientName: null,
    });
    expect(v["ticket.reopenSlaDueAt"]).toBe(NOT_AVAILABLE);
    expect(v["ticket.closureReason"]).toBe(NOT_AVAILABLE);
    expect(v["ticket.completionReport"]).toBe(NOT_AVAILABLE);
    expect(v["client.companyName"]).toBe(NOT_AVAILABLE);
  });

  it("datas no fuso da empresa", () => {
    expect(values()["ticket.slaDueAt"]).toBe("10/09/2026, 12:00");
    expect(values()["date.today"]).toBe("30/09/2026");
  });
});

describe("renderCommunication — segurança", () => {
  it("variável fora da allowlist é recusada (injeção de template)", () => {
    for (const body of [
      "{{process.env.SMTP_PASS}}",
      "{{ticket.requesterEmail}}",
      "{{ constructor }}",
    ]) {
      expect(() =>
        renderCommunication({ subject: "Oi", body }, values(), LAYOUT),
      ).toThrow(BadRequestError);
    }
    expect(() =>
      renderCommunication(
        { subject: "{{token}}", body: "ok" },
        values(),
        LAYOUT,
      ),
    ).toThrow(BadRequestError);
  });

  it("passada única: valor contendo {{…}} não é expandido de novo", () => {
    const r = renderCommunication(
      { subject: "Oi", body: "Nome: {{ticket.requesterName}}" },
      values({ requesterName: "{{ticket.protocol}}" }),
      LAYOUT,
    );
    expect(r.text).toBe("Nome: {{ticket.protocol}}");
  });

  it("HTML do texto e dos valores é escapado (XSS)", () => {
    const r = renderCommunication(
      {
        subject: "Oi",
        body: "<img src=x onerror=alert(1)>\n{{ticket.requesterName}}",
      },
      values({ requesterName: "<script>alert(2)</script>" }),
      LAYOUT,
    );
    expect(r.html).not.toMatch(/<script|<img/i);
    expect(r.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(r.html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(r.text).toContain("<script>alert(2)</script>");
  });

  it("assunto: CR/LF e HTML recusados (header injection); quebras de valor viram espaço", () => {
    expect(() =>
      renderCommunication(
        { subject: "Oi\r\nBcc: x@evil.test", body: "ok" },
        values(),
        LAYOUT,
      ),
    ).toThrow(BadRequestError);
    expect(() =>
      renderCommunication(
        { subject: "<b>Oi</b>", body: "ok" },
        values(),
        LAYOUT,
      ),
    ).toThrow(BadRequestError);
    const r = renderCommunication(
      { subject: "Parecer: {{ticket.completionReport}}", body: "ok" },
      values(),
      LAYOUT,
    );
    expect(r.subject).toBe("Parecer: Ajustado o fluxo de sessão. Cache limpo.");
  });

  it("texto: caractere de controle, vazio e tamanho são recusados", () => {
    expect(() =>
      renderCommunication(
        { subject: "Oi", body: "a\u0000b" },
        values(),
        LAYOUT,
      ),
    ).toThrow(BadRequestError);
    expect(() =>
      renderCommunication({ subject: "Oi", body: "   " }, values(), LAYOUT),
    ).toThrow(BadRequestError);
    expect(() =>
      renderCommunication(
        { subject: "Oi", body: "x".repeat(COMMUNICATION_BODY_MAX + 1) },
        values(),
        LAYOUT,
      ),
    ).toThrow(BadRequestError);
  });

  it("parágrafos e quebras de linha preservados no HTML", () => {
    const r = renderCommunication(
      { subject: "Oi", body: "linha 1\nlinha 2\n\nparágrafo" },
      values(),
      LAYOUT,
    );
    expect(r.html).toContain("linha 1<br/>linha 2</p>");
    expect(r.html).toContain(">parágrafo</p>");
  });
});

describe("maskRecipient", () => {
  it("nunca devolve o endereço inteiro", () => {
    expect(maskRecipient("maria@exemplo.com")).toBe("ma•••@exemplo.com");
    expect(maskRecipient("m@x.io")).toBe("m•••@x.io");
    expect(maskRecipient(null)).toBe(NOT_AVAILABLE);
    expect(maskRecipient("sem-arroba")).toBe(NOT_AVAILABLE);
  });
});

describe("confidencialidade da execução", () => {
  it("o responsável nunca chega ao solicitante, nem em modelo já salvo", () => {
    const v = communicationValues(CTX);
    expect(v["ticket.assigneeName"]).toBe(ASSIGNEE_PUBLIC_LABEL);
    expect(v["ticket.assigneeName"]).not.toContain("Ana");
    const out = renderCommunication(
      { subject: "Oi", body: "Responsável: {{ticket.assigneeName}}" },
      v,
      LAYOUT,
    );
    expect(JSON.stringify(out)).not.toContain("Ana Técnica");
    expect(JSON.stringify(out)).toContain(ASSIGNEE_PUBLIC_LABEL);
  });

  it("nenhum modelo padrão cita o responsável", () => {
    for (const t of COMMUNICATION_TEMPLATES) {
      expect(t.body).not.toMatch(/assigneeName|Responsável/i);
    }
  });
});

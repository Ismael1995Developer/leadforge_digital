import { describe, expect, it } from "vitest";
import {
  assertHrefPlaceholdersAreUrls,
  assertTemplateVariablesAllowed,
  extractTemplateVariablePaths,
  interpolateBodyTemplate,
  interpolateSubjectTemplate,
  interpolateTemplate,
  isAllowedTemplateVariable,
  listAllowedTemplateVariables,
  listTemplateVariableDefs,
} from "./variables";

describe("template variables allowlist tipada", () => {
  it("ticket.opened lista variáveis conhecidas com tipos", () => {
    const vars = listAllowedTemplateVariables("ticket.opened");
    expect(vars).toContain("ticket.number");
    expect(vars).toContain("brand.name");
    expect(vars).toContain("panelUrl");
    expect(isAllowedTemplateVariable("ticket.opened", "user.password")).toBe(
      false,
    );
    expect(
      isAllowedTemplateVariable("ticket.opened", "process.env.SMTP_PASS"),
    ).toBe(false);
    const defs = listTemplateVariableDefs("ticket.opened");
    expect(defs.find((d) => d.key === "panelUrl")?.type).toBe("URL");
    expect(defs.find((d) => d.key === "ticket.subject")?.type).toBe("TEXT");
  });

  it("interpola só allowlist e escapa HTML no corpo", () => {
    const out = interpolateTemplate(
      "OS {{ticket.number}} — {{ticket.subject}}",
      "ticket.opened",
      {
        "ticket.number": "42",
        "ticket.subject": '<img src=x onerror="alert(1)">',
      },
    );
    expect(out).toBe("OS 42 — &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("rejeita variável fora da allowlist", () => {
    expect(() =>
      interpolateTemplate("{{user.password}}", "ticket.opened", {
        "user.password": "secret",
      }),
    ).toThrow(/não permitida/i);
  });

  it("assertTemplateVariablesAllowed valida o template inteiro", () => {
    expect(() =>
      assertTemplateVariablesAllowed(
        "ticket.opened",
        "Olá {{ticket.requesterName}} {{evil.token}}",
      ),
    ).toThrow(/evil\.token/i);
    expect(
      extractTemplateVariablePaths("{{ticket.code}} e {{brand.name}}"),
    ).toEqual(["ticket.code", "brand.name"]);
  });

  it("subject bloqueia HTML e CRLF", () => {
    expect(() =>
      interpolateSubjectTemplate(
        "Hi <b>{{ticket.number}}</b>",
        "ticket.opened",
        { "ticket.number": "1" },
      ),
    ).toThrow(/HTML/i);
    expect(() =>
      interpolateSubjectTemplate("a\r\nBcc: evil@x", "ticket.opened", {}),
    ).toThrow(/controle/i);
    expect(
      interpolateSubjectTemplate("OS {{ticket.number}}", "ticket.opened", {
        "ticket.number": "9",
      }),
    ).toBe("OS 9");
  });

  it("TEXT não pode ser usada em href", () => {
    expect(() =>
      assertHrefPlaceholdersAreUrls(
        "ticket.opened",
        '<a href="{{ticket.subject}}">x</a>',
      ),
    ).toThrow(/somente URL/i);
  });

  it("URL tipada interpola em href; TEXT escapa no texto", () => {
    const out = interpolateBodyTemplate(
      '<p>{{ticket.subject}}</p><a href="{{panelUrl}}">abrir</a>',
      "ticket.opened",
      {
        "ticket.subject": "A < B",
        panelUrl:
          "https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview",
      },
    );
    expect(out).toContain("A &lt; B");
    expect(out).toContain(
      'href="https://leadforgedigital.com.br/dashboard/tickets?ticketId=preview"',
    );
  });

  it("rejeita javascript: como valor de URL", () => {
    expect(() =>
      interpolateBodyTemplate('<a href="{{panelUrl}}">x</a>', "ticket.opened", {
        panelUrl: "javascript:alert(1)",
      }),
    ).toThrow(/URL/i);
  });
});

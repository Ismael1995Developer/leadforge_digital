import { describe, expect, it } from "vitest";
import { assertSafeHrefUrl, sanitizeTransactionalEmailHtml } from "./sanitize";

describe("sanitizeTransactionalEmailHtml", () => {
  it("remove script, iframe, svg e handlers", () => {
    const dirty = `
      <p>Olá {{ticket.requesterName}}</p>
      <script>alert(1)</script>
      <iframe src="https://evil.test"></iframe>
      <svg onload="alert(1)"></svg>
      <img src=x onerror="alert(1)">
      <a href="javascript:alert(1)">x</a>
      <a href="{{panelUrl}}">ok</a>
    `;
    const { html, stripped } = sanitizeTransactionalEmailHtml(dirty);
    expect(stripped).toBe(true);
    expect(html).not.toMatch(/script|iframe|svg|img|onerror|javascript/i);
    expect(html).toContain("{{ticket.requesterName}}");
    expect(html).toContain('href="{{panelUrl}}"');
    expect(html).toContain("<p>");
  });

  it("preserva tags permitidas e placeholders", () => {
    const src =
      "<p><strong>{{ticket.protocol}}</strong></p><ul><li>a</li></ul>";
    const { html, stripped } = sanitizeTransactionalEmailHtml(src);
    expect(html).toContain("<strong>{{ticket.protocol}}</strong>");
    expect(html).toContain("<ul>");
    expect(stripped).toBe(false);
  });

  it("bloqueia data: e file:", () => {
    const { html } = sanitizeTransactionalEmailHtml(
      '<a href="data:text/html,hi">x</a><a href="file:///etc/passwd">y</a>',
    );
    expect(html).not.toMatch(/data:|file:/i);
  });

  it("rejeita documento HTML completo (não é fragmento)", () => {
    expect(() =>
      sanitizeTransactionalEmailHtml(
        "<!DOCTYPE html><html><body><p>x</p></body></html>",
      ),
    ).toThrow(/fragmento/i);
  });
});

describe("assertSafeHrefUrl", () => {
  it("aceita https", () => {
    expect(assertSafeHrefUrl("https://leadforgedigital.com.br/x")).toContain(
      "https://",
    );
  });

  it("aceita mailto", () => {
    expect(assertSafeHrefUrl("mailto:ops@preview.invalid")).toContain(
      "mailto:",
    );
  });

  it("rejeita javascript e data", () => {
    expect(() => assertSafeHrefUrl("javascript:alert(1)")).toThrow();
    expect(() => assertSafeHrefUrl("data:text/html,x")).toThrow();
    expect(() => assertSafeHrefUrl("http://insecure.test")).toThrow();
  });
});

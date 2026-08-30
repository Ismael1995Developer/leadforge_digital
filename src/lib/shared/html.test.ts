import { describe, it, expect } from "vitest";
import { escapeHtml } from "./html";

describe("escapeHtml", () => {
  it("escapa & < > \" '", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
  });

  it("<script> vira texto, nunca markup executável", () => {
    const result = escapeHtml("<script>alert(1)</script>");
    expect(result).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(result).not.toContain("<script>");
  });

  it("<img> com onerror vira texto, nunca uma tag real", () => {
    const result = escapeHtml('<img src=x onerror="alert(1)">');
    expect(result).not.toContain("<img");
    expect(result).toContain("&lt;img");
  });

  it("'&' já presente não é escapado duas vezes (ordem correta das trocas)", () => {
    expect(escapeHtml("Tom & Jerry")).toBe("Tom &amp; Jerry");
  });

  it("quebra de linha é preservada — texto multi-linha continua legível", () => {
    const result = escapeHtml("Linha 1\nLinha 2");
    expect(result).toBe("Linha 1\nLinha 2");
    expect(result.split("\n")).toHaveLength(2);
  });

  it("texto sem caractere especial passa direto", () => {
    expect(escapeHtml("Texto normal 123")).toBe("Texto normal 123");
  });

  it("string vazia continua vazia", () => {
    expect(escapeHtml("")).toBe("");
  });
});

/**
 * Servir anexo é o momento em que um upload de terceiro pode virar código
 * rodando na nossa origem. Estes testes vigiam exatamente isso.
 */

import { describe, expect, it } from "vitest";
import {
  attachmentHeaders,
  canPreview,
  contentDisposition,
  safeContentType,
} from "./attachment-serving";

describe("safeContentType", () => {
  it("deriva da extensão, não do que o upload declarou", () => {
    expect(safeContentType("print.png")).toBe("image/png");
    expect(safeContentType("nota.pdf")).toBe("application/pdf");
    expect(safeContentType("tela.mp4")).toBe("video/mp4");
  });

  it("ignora maiúsculas na extensão", () => {
    expect(safeContentType("FOTO.JPG")).toBe("image/jpeg");
  });

  it("extensão desconhecida vira octet-stream, nunca um palpite", () => {
    expect(safeContentType("coisa.xyz")).toBe("application/octet-stream");
    expect(safeContentType("sem-extensao")).toBe("application/octet-stream");
  });

  it("NUNCA declara text/html — nem para um arquivo .html", () => {
    // `.html` não está na allowlist de upload; se algum dia entrar por outro
    // caminho, o tipo servido continua sendo o genérico.
    expect(safeContentType("pagina.html")).toBe("application/octet-stream");
    expect(safeContentType("vetor.svg")).toBe("application/octet-stream");
  });
});

describe("contentDisposition", () => {
  it("imagem raster CONFIRMADA é inline — é o caso da prévia", () => {
    expect(contentDisposition("print.png", true)).toMatch(/^inline;/);
    expect(contentDisposition("foto.jpeg", true)).toMatch(/^inline;/);
  });

  it("imagem NÃO confirmada desce como download — na dúvida, não abre", () => {
    // Extensão de imagem sem confirmação do conteúdo: é o caso de um anexo
    // gravado antes de a verificação de assinatura existir.
    expect(contentDisposition("print.png", false)).toMatch(/^attachment;/);
    expect(contentDisposition("print.png")).toMatch(/^attachment;/);
  });

  it("PDF, Word, vídeo e texto BAIXAM, nunca abrem na página", () => {
    for (const nome of ["nota.pdf", "doc.docx", "tela.mp4", "saida.log"]) {
      // Nem com a confirmação de conteúdo: não são imagem raster.
      expect(contentDisposition(nome, true)).toMatch(/^attachment;/);
    }
  });

  it("SVG e HTML baixam — seriam XSS na nossa origem se abrissem", () => {
    expect(contentDisposition("vetor.svg", true)).toMatch(/^attachment;/);
    expect(contentDisposition("pagina.html", true)).toMatch(/^attachment;/);
  });

  it("nome com aspas não consegue fechar o cabeçalho", () => {
    // Um nome como `a";x="b` quebraria o cabeçalho em dois se entrasse cru.
    const h = contentDisposition('a";evil="b.png');
    const simples = h.match(/filename="([^"]*)"/)?.[1] ?? "";
    expect(simples).not.toContain('"');
  });

  it("preserva acento no nome via filename*", () => {
    const h = contentDisposition("relatório.pdf");
    expect(h).toContain("filename*=UTF-8''");
    expect(h).toContain(encodeURIComponent("relatório.pdf"));
  });
});

describe("canPreview", () => {
  it("só imagem raster tem prévia", () => {
    expect(canPreview("print.png")).toBe(true);
    expect(canPreview("foto.webp")).toBe(true);
    expect(canPreview("nota.pdf")).toBe(false);
    expect(canPreview("vetor.svg")).toBe(false);
    // HEIC o navegador não desenha; prévia quebrada é pior que sem prévia.
    expect(canPreview("foto.heic")).toBe(false);
  });

  it("a regra da prévia é a MESMA do inline — nunca divergem", () => {
    for (const nome of ["a.png", "a.pdf", "a.svg", "a.mp4", "a.webp"]) {
      // Com o conteúdo confirmado, as duas decisões têm que coincidir.
      const inline = contentDisposition(nome, true).startsWith("inline;");
      expect(canPreview(nome)).toBe(inline);
    }
  });
});

describe("attachmentHeaders", () => {
  it("traz as proteções todas juntas — nenhuma rota serve pela metade", () => {
    const h = attachmentHeaders("print.png", 1234, true);
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Content-Security-Policy"]).toContain("default-src 'none'");
    expect(h["Content-Security-Policy"]).toContain("sandbox");
    expect(h["Cache-Control"]).toContain("no-store");
    expect(h["Content-Length"]).toBe("1234");
  });

  it("não vaza caminho físico em cabeçalho nenhum", () => {
    const h = attachmentHeaders("print.png", 10);
    const tudo = JSON.stringify(h);
    expect(tudo).not.toContain("uploads");
    expect(tudo).not.toContain("/tickets/");
  });
});

import { describe, expect, it } from "vitest";
import {
  isVerifiedRasterImage,
  SIGNATURE_HEAD_BYTES,
  verifySignature,
} from "./file-signature";

/** Monta um cabeçalho a partir de bytes, preenchendo o resto com zeros. */
function head(...bytes: number[]): Uint8Array {
  const b = new Uint8Array(SIGNATURE_HEAD_BYTES);
  b.set(bytes.slice(0, SIGNATURE_HEAD_BYTES));
  return b;
}

function texto(s: string, offset = 0): Uint8Array {
  const b = new Uint8Array(SIGNATURE_HEAD_BYTES);
  for (let i = 0; i < s.length && offset + i < b.length; i++) {
    b[offset + i] = s.charCodeAt(i);
  }
  return b;
}

const PNG = head(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = head(0xff, 0xd8, 0xff, 0xe0);
const PDF = texto("%PDF-1.7");

describe("arquivos legítimos passam", () => {
  it("reconhece PNG, JPEG, GIF e PDF pelo conteúdo", () => {
    expect(verifySignature("print.png", PNG).ok).toBe(true);
    expect(verifySignature("foto.jpg", JPEG).ok).toBe(true);
    expect(verifySignature("anim.gif", texto("GIF89a")).ok).toBe(true);
    expect(verifySignature("nota.pdf", PDF).ok).toBe(true);
  });

  it("WebP exige o subtipo, não só o contêiner RIFF", () => {
    const b = new Uint8Array(SIGNATURE_HEAD_BYTES);
    b.set(
      [..."RIFF"].map((c) => c.charCodeAt(0)),
      0,
    );
    b.set(
      [..."WEBP"].map((c) => c.charCodeAt(0)),
      8,
    );
    expect(verifySignature("img.webp", b).ok).toBe(true);

    // RIFF sem WEBP é WAV/AVI renomeado.
    const so_riff = texto("RIFF");
    expect(verifySignature("img.webp", so_riff).ok).toBe(false);
  });

  it("texto não tem assinatura — qualquer conteúdo serve", () => {
    expect(verifySignature("saida.log", texto("2026-09-17 erro")).ok).toBe(
      true,
    );
    expect(verifySignature("dados.csv", texto("a,b,c")).ok).toBe(true);
  });
});

describe("o que a camada existe para barrar", () => {
  it("executável Windows renomeado para .png NÃO passa", () => {
    // MIME e extensão diziam "imagem"; o conteúdo diz outra coisa.
    const r = verifySignature("print.png", texto("MZ"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("FORBIDDEN");
      expect(r.message).toContain("executável");
    }
  });

  it("ELF, Mach-O, classe Java e shebang também barram", () => {
    expect(verifySignature("a.png", head(0x7f, 0x45, 0x4c, 0x46)).ok).toBe(
      false,
    );
    expect(verifySignature("a.png", head(0xcf, 0xfa, 0xed, 0xfe)).ok).toBe(
      false,
    );
    expect(verifySignature("a.png", head(0xca, 0xfe, 0xba, 0xbe)).ok).toBe(
      false,
    );
    expect(verifySignature("a.txt", texto("#!/bin/sh")).ok).toBe(false);
  });

  it("executável barra MESMO numa extensão de texto, que aceitaria tudo", () => {
    // É a checagem que não depende de o atacante escolher mal a extensão.
    const r = verifySignature("notas.txt", texto("MZ"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("FORBIDDEN");
  });

  it("HTML renomeado para .png não passa", () => {
    const r = verifySignature("x.png", texto("<html><script>"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("MISMATCH");
  });

  it("PDF renomeado para .png não passa — a extensão tem que bater", () => {
    expect(verifySignature("x.png", PDF).ok).toBe(false);
  });

  it("arquivo vazio não passa", () => {
    const r = verifySignature("x.png", new Uint8Array(0));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("EMPTY");
  });

  it("a mensagem fala com o solicitante, sem jargão", () => {
    const r = verifySignature("foto.png", texto("<html>"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain("foto.png");
      expect(r.message).not.toMatch(/magic|signature|offset|byte/i);
    }
  });
});

describe("isVerifiedRasterImage — quem ganha prévia", () => {
  it("imagem raster confirmada pelo conteúdo pode ter prévia", () => {
    expect(isVerifiedRasterImage("print.png", PNG)).toBe(true);
    expect(isVerifiedRasterImage("foto.jpeg", JPEG)).toBe(true);
  });

  it("imagem com extensão certa e conteúdo errado NÃO ganha prévia", () => {
    // É o caso que justifica a camada: sem ela, o `inline` seria dado a um
    // arquivo que não é imagem.
    expect(isVerifiedRasterImage("print.png", texto("<html>"))).toBe(false);
  });

  it("PDF e vídeo nunca ganham prévia, mesmo íntegros", () => {
    expect(isVerifiedRasterImage("nota.pdf", PDF)).toBe(false);
    expect(isVerifiedRasterImage("v.mp4", texto("ftyp", 4))).toBe(false);
  });

  it("HEIC não ganha prévia — navegador não desenha", () => {
    expect(isVerifiedRasterImage("foto.heic", texto("ftyp", 4))).toBe(false);
  });
});

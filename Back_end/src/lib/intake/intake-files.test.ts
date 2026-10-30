import { describe, expect, it } from "vitest";
import {
  intakeFileExtension,
  isAcceptedIntakeDocument,
  readIntakeFileHead,
} from "./intake-files";

const bytes = (s: string) => new TextEncoder().encode(s);
const PDF = bytes("%PDF-1.7 conta de luz");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const HTML = bytes("<html><script>alert(1)</script></html>");

describe("isAcceptedIntakeDocument — anexos do intake solar (SEC-008)", () => {
  it("aceita PDF e imagem confirmados pelos bytes", () => {
    expect(isAcceptedIntakeDocument("conta.pdf", PDF)).toBe(true);
    expect(isAcceptedIntakeDocument("padrao.PNG", PNG)).toBe(true);
    expect(isAcceptedIntakeDocument("rg.jpeg", JPEG)).toBe(true);
  });

  it("recusa HTML e SVG, qualquer que seja o tipo declarado", () => {
    expect(isAcceptedIntakeDocument("x.html", HTML)).toBe(false);
    expect(isAcceptedIntakeDocument("logo.svg", bytes("<svg></svg>"))).toBe(
      false,
    );
  });

  it("recusa extensão aceita com conteúdo de outra coisa", () => {
    expect(isAcceptedIntakeDocument("conta.pdf", HTML)).toBe(false);
    expect(isAcceptedIntakeDocument("foto.png", HTML)).toBe(false);
  });

  it("recusa formatos fora da lista, mesmo legítimos", () => {
    expect(isAcceptedIntakeDocument("planilha.xlsx", bytes("PK\x03\x04"))).toBe(
      false,
    );
    expect(isAcceptedIntakeDocument("sem-extensao", PDF)).toBe(false);
  });

  it("lê só o começo do arquivo", async () => {
    const file = new File([PDF, new Uint8Array(1000)], "conta.pdf");
    const head = await readIntakeFileHead(file);
    expect(head.length).toBe(64);
    expect(isAcceptedIntakeDocument(file.name, head)).toBe(true);
  });

  it("a extensão do log é curta e em minúsculas", () => {
    expect(intakeFileExtension("A.PDF")).toBe(".pdf");
    expect(intakeFileExtension("x." + "a".repeat(40)).length).toBe(12);
    expect(intakeFileExtension("sem")).toBe("");
  });
});

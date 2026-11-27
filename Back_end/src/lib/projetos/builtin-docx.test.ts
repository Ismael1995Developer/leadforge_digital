import path from "node:path";
import { describe, expect, it } from "vitest";
import { caminhosModeloEmbutido, lerModeloEmbutido } from "./builtin-docx";

function normaliza(p: string): string {
  return p.split(path.sep).join("/");
}

describe("modelo .docx embutido", () => {
  it("lê o Anexo E a partir do módulo, sem depender do cwd", async () => {
    const bytes = await lerModeloEmbutido("anexo_e.docx");
    expect(bytes).not.toBeNull();
    expect(bytes!.subarray(0, 2).toString("utf8")).toBe("PK");

    const caminhos = caminhosModeloEmbutido("anexo_e.docx");
    expect(path.isAbsolute(caminhos[0]!)).toBe(true);
    expect(normaliza(caminhos[0]!)).toMatch(
      /Front_End\/public\/doc-templates\/anexo_e\.docx$/,
    );
  });

  it("também encontra o Anexo F", async () => {
    const bytes = await lerModeloEmbutido("anexo_f.docx");
    expect(bytes).not.toBeNull();
    expect(bytes!.subarray(0, 2).toString("utf8")).toBe("PK");
  });

  it("recusa nome que saia da pasta de modelos", async () => {
    expect(caminhosModeloEmbutido("../package.json")).toEqual([]);
    expect(caminhosModeloEmbutido("anexo_e.pdf")).toEqual([]);
    expect(await lerModeloEmbutido("../../.env")).toBeNull();
  });
});

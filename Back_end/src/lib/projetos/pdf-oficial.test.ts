import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";
import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { lerModeloEmbutido } from "./builtin-docx";
import { getProjectDocuments } from "./config";
import { generateOfficialDocumentPdf } from "./pdf";

function documento(id: "anexo_e" | "anexo_f") {
  const doc = getProjectDocuments("microgeracao_fv", "RGE").find(
    (item) => item.id === id,
  );
  if (!doc) throw new Error(`documento ${id} ausente para a RGE`);
  return doc;
}

/** .docx mínimo com o texto do modelo salvo e a tag do campo. */
function modeloSalvo(texto: string, tag: string): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:tblGrid><w:gridCol w:w="5000"/><w:gridCol w:w="5000"/></w:tblGrid>
      <w:tr>
        <w:tc>
          <w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="BDD6EE"/></w:tcPr>
          <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${texto}</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:t>{${tag}}</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/>
    </w:sectPr>
  </w:body>
</w:document>`;
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file("word/document.xml", document);
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`,
  );
  return zip.generate({ type: "nodebuffer" });
}

function textoDoPdf(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const partes: Buffer[] = [];
  let i = 0;
  while (i < buf.length) {
    const inicio = buf.indexOf("stream", i);
    if (inicio < 0) break;
    let dados = inicio + "stream".length;
    if (buf[dados] === 0x0d && buf[dados + 1] === 0x0a) dados += 2;
    else if (buf[dados] === 0x0a) dados += 1;
    const fim = buf.indexOf("endstream", dados);
    if (fim < 0) break;
    let corte = fim;
    if (buf[corte - 1] === 0x0a) corte -= 1;
    if (buf[corte - 1] === 0x0d) corte -= 1;
    const fatia = buf.subarray(dados, corte);
    try {
      partes.push(zlib.inflateSync(fatia));
    } catch {
      partes.push(fatia);
    }
    i = fim + "endstream".length;
  }
  const cru = Buffer.concat(partes).toString("latin1");
  const pedacos: string[] = [];
  for (const m of cru.matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
    const hex = (m[1] ?? "").replace(/\s+/g, "");
    if (hex.length < 2 || hex.length % 2 !== 0) continue;
    let texto = "";
    for (let p = 0; p < hex.length; p += 2) {
      texto += String.fromCharCode(parseInt(hex.slice(p, p + 2), 16));
    }
    pedacos.push(texto);
  }
  return pedacos.join("");
}

function exige(texto: string, alvo: string) {
  if (!texto.includes(alvo)) {
    throw new Error(
      `PDF sem "${alvo}" (inicio: ${JSON.stringify(texto.slice(0, 180))})`,
    );
  }
}

describe("PDF do documento oficial", () => {
  it("usa o modelo salvo da concessionária, não a lista genérica de campos", async () => {
    const bytes = await generateOfficialDocumentPdf(
      documento("anexo_e"),
      { codigoUC: "UC-RGE-99" },
      modeloSalvo("PADRAO RGE SALVO", "codigoUC"),
      "Projeto Ultratech",
    );
    expect(Buffer.from(bytes.subarray(0, 4)).toString("utf8")).toBe("%PDF");
    const texto = textoDoPdf(bytes);
    exige(texto, "PADRAO RGE SALVO");
    exige(texto, "UC-RGE-99");
    expect(texto).not.toContain("Gerado em");
  });

  it("desenha o Anexo E embutido da RGE com o valor preenchido", async () => {
    const modelo = await lerModeloEmbutido("anexo_e.docx");
    expect(modelo).not.toBeNull();
    const bytes = await generateOfficialDocumentPdf(
      documento("anexo_e"),
      { codigoUC: "UC-RGE-99" },
      modelo!,
      "Projeto Ultratech",
    );
    const texto = textoDoPdf(bytes);
    exige(texto, "FORMUL");
    exige(texto, "UC-RGE-99");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(0);
    expect(pdf.getPageCount()).toBeLessThanOrEqual(8);
  });

  it("desenha o Anexo F embutido da RGE com o valor preenchido", async () => {
    const modelo = await lerModeloEmbutido("anexo_f.docx");
    expect(modelo).not.toBeNull();
    const bytes = await generateOfficialDocumentPdf(
      documento("anexo_f"),
      { numeroUC: "UC-F-77" },
      modelo!,
      "Projeto Ultratech",
    );
    const texto = textoDoPdf(bytes);
    exige(texto, "ANEXO F");
    exige(texto, "UC-F-77");
  });
});

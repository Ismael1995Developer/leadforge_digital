/**
 * Converte o .docx OFICIAL do Anexo E (GED 15303) num TEMPLATE com tags
 * docxtemplater (convenção: tag = nome do campo do config). Roda 1x para
 * gerar Back_end/src/lib/projetos/templates/anexo_e.docx (versionado no repo).
 *
 * Placeholders do oficial (todos verificados como runs <w:t> limpos):
 *   "0000000000" → {codigoUC}   "0000" → {potenciaKw}
 *   12× "Informar" (ordem) e 2× "Inserir" → tags ou vazio
 *   23 checkboxes (w14:checkbox, na ordem visual) → tag ☒/☐ ou ☐ literal
 *   1ª data CC ("Clique ou toque...") → {data}
 *
 * Uso: node scripts/build-anexo-e-template.mjs "<caminho do .docx oficial>"
 */
import fs from "fs";
import path from "path";
import PizZip from "pizzip";

const OFICIAL =
  process.argv[2] ||
  "C:/Users/CLIENTE/Desktop/Drive Ultra/Ultratech energia solar/EMPRESAS PARCEIRAS/anexos editaveis/Documentação atualizada GED15303/Formulário (Anexo E - GED 15303).docx";

const OUT = path.join("public", "doc-templates", "anexo_e.docx");

// Run de caixa de seleção preservando a fonte de símbolo do oficial.
const boxRun = (inner) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:eastAsia="MS Gothic" w:hAnsi="Segoe UI Symbol" w:cs="Segoe UI Symbol"/><w:color w:val="000000"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${inner}</w:t></w:r>`;

// Ordem visual dos 23 checkboxes → tag (ou null = ☐ literal, declaração não gerida).
const CHECKBOX_TAGS = [
  "fontePrimaria_solar",
  "fontePrimaria_hidraulica",
  "fontePrimaria_eolica",
  "fontePrimaria_biomassa",
  "fontePrimaria_cogeracao",
  "fontePrimaria_outra",
  "tipoGeracao_sincrona",
  "tipoGeracao_inversor",
  "tipoGeracao_mista",
  "tipoGeracao_outra",
  "modalidadeCompensacao_autoconsumo_local",
  "modalidadeCompensacao_autoconsumo_remoto",
  "modalidadeCompensacao_multiplas_uc",
  "modalidadeCompensacao_geracao_compartilhada",
  "decl41",
  "decl42",
  "decl43",
  "decl44",
  null, // 4.5
  null, // 4.5.1
  null, // 4.5.2
  null, // 4.5.3
  "decl46",
];

// Ordem das 12 ocorrências de "Informar" → tag (string vazia = limpar).
const INFORMAR_TAGS = [
  "", // 2.1 Outra (especificar)
  "", // 2.3 Outra (especificar)
  "inversorFabricante",
  "inversorModelo",
  "inversorQuantidade",
  "inversorTensaoNominal",
  "inversorPotenciaNominal",
  "armazenamento",
  "solicitanteNome",
  "solicitanteContato",
  "local", // 5. Local
  "", // 6. Termo de Aceite (não gerido aqui)
];

function main() {
  const buf = fs.readFileSync(OFICIAL);
  const zip = new PizZip(buf);
  let xml = zip.file("word/document.xml").asText();

  // 1) Checkboxes (na ordem). Substitui o <w:sdt>...checkbox...</w:sdt> inteiro.
  let cbIndex = 0;
  const cbRe = /<w:sdt>(?:(?!<\/w:sdt>)[\s\S])*?w14:checkbox[\s\S]*?<\/w:sdt>/g;
  xml = xml.replace(cbRe, () => {
    const tag = CHECKBOX_TAGS[cbIndex++];
    return boxRun(tag ? `{${tag}}` : "☐");
  });
  if (cbIndex !== CHECKBOX_TAGS.length)
    throw new Error(
      `Checkboxes: esperado ${CHECKBOX_TAGS.length}, achei ${cbIndex}`,
    );

  // 2) Código da UC e Potência (runs isolados).
  xml = replaceOnce(xml, />0000000000</, ">{codigoUC}<");
  xml = replaceOnce(xml, />0000</, ">{potenciaKw}<");

  // 3) "Informar" na ordem.
  let infIndex = 0;
  xml = xml.replace(/(<w:t[^>]*>)Informar(<\/w:t>)/g, (_m, a, b) => {
    const tag = INFORMAR_TAGS[infIndex++];
    return `${a}${tag ? `{${tag}}` : ""}${b}`;
  });
  if (infIndex !== INFORMAR_TAGS.length)
    throw new Error(
      `Informar: esperado ${INFORMAR_TAGS.length}, achei ${infIndex}`,
    );

  // 4) "Inserir" (2×, células de assinatura) → vazio.
  xml = xml.replace(/(<w:t[^>]*>)Inserir(<\/w:t>)/g, "$1$2");

  // 5) Primeira data CC ("Clique ou toque...") → {data}; a 2ª (termo) → vazio.
  let dtIndex = 0;
  xml = xml.replace(
    /(<w:t[^>]*>)Clique ou toque aqui para inserir uma data\.(<\/w:t>)/g,
    (_m, a, b) => `${a}${dtIndex++ === 0 ? "{data}" : ""}${b}`,
  );

  zip.file("word/document.xml", xml);
  const out = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out);
  console.log(`OK → ${OUT} (${out.length} bytes)`);
  console.log(`checkboxes=${cbIndex} informar=${infIndex} datas=${dtIndex}`);
}

function replaceOnce(s, re, rep) {
  let done = false;
  return s.replace(re, (m) => {
    if (done) return m;
    done = true;
    return rep;
  });
}

main();

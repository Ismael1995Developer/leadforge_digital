/**
 * Converte o .docx OFICIAL do Anexo F (GED 15303, modelo Sustenta) num TEMPLATE
 * com tags docxtemplater (convenção: tag = nome do campo do config ANEXO_F).
 * Roda 1x para gerar Front_End/public/doc-templates/anexo_f.docx (versionado no repo).
 *
 * Diferente do Anexo E (placeholders textuais "Informar"/"0000"), o modelo do
 * Anexo F é uma TABELA: cada rótulo fica numa célula e o valor na célula
 * seguinte (vazia, ou com "Clique aqui..."/"Escolher um item."). Então a
 * estratégia é: para cada campo, achar o rótulo e injetar a tag na PRIMEIRA
 * célula de valor logo após ele (coluna "Existente" nas linhas de 2 colunas —
 * bate com os modelos preenchidos reais).
 *
 * Uso: node scripts/build-anexo-f-template.mjs "<caminho do .docx oficial>"
 */
import fs from "fs";
import path from "path";
import PizZip from "pizzip";

const OFICIAL =
  process.argv[2] ||
  "C:/Users/CLIENTE/Desktop/Drive Ultra/Ultratech energia solar/EMPRESAS PARCEIRAS/DESLIGADAS/SUSTENTA ENERGIA SOLAR/PROJETOS/CPFL/concluidos/Marcelo Sonego/modelo anexo f novo.docx";

const OUT = path.join("public", "doc-templates", "anexo_f.docx");

// campo (tag) → trecho do rótulo (âncora) a procurar no .docx oficial.
// A ordem não importa (cada âncora é única); dataOperacao preenche 2.10 e 3.10.
const FIELDS = [
  ["titularNome", "Nome do titular"],
  ["titularDoc", "CNPJ ou CPF (titular)"],
  ["numeroUC", "Número da UC"],
  ["titularEndereco", "Endereço do titular"],
  ["titularCep", "CEP do titular"],
  ["titularMunicipio", "Município do titular"],
  ["latitude", "Latitude (SIRGAS 2000)"],
  ["longitude", "Longitude (SIRGAS 2000)"],
  ["titularTelefone", "Telefone do titular"],
  ["titularEmail", "E-mail do titular"],
  ["padraoEntrada", "Padrão de Entrada"],
  ["tipoAtendimento", "Tipo de Atendimento"],
  ["numeroFases", "Número de Fases da Instalação"],
  ["cabosSecao", "Cabos (seção transversal)"],
  ["caixaMedicao", "Caixa de Medição"],
  ["disjuntor", "Disjuntor (A)"],
  ["respTecnicoNome", "Nome do responsável técnico"],
  ["respTecnicoCrea", "Número do registro (CREA"],
  ["respTecnicoTelefone", "Número do telefone do responsável técnico"],
  ["qtdModulos", "Quantidade total de módulos"],
  ["fabricanteModulos", "Listar fabricantes dos módulos"],
  ["modeloModulos", "Listar modelos dos módulos"],
  ["areaArranjos", "Área total ocupada pelos arranjos"],
  ["qtdInversores", "Quantidade total de inversores"],
  ["fabricanteInversores", "Listar fabricantes dos inversores"],
  ["modeloInversores", "Listar modelos dos inversores"],
  ["potenciaPicoModulos", "Potência de pico dos módulos"],
  ["potenciaPicoInversores", "Potência de pico dos inversores"],
];

// Run Arial (bate com a fonte dos rótulos) contendo a tag.
const tagRun = (tag) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">{${tag}}</w:t></w:r>`;

const PLACEHOLDER_RE =
  /<w:t[^>]*>(?:Clique aqui[^<]*|Escolher um item[^<]*|Clique ou toque[^<]*)<\/w:t>/;

/**
 * Injeta {tag} na primeira célula de valor após a `occurrence`-ésima
 * ocorrência de `label`. Se a célula tiver um placeholder ("Clique aqui..."),
 * substitui o texto dele; senão insere um run novo antes do fim do parágrafo.
 */
function inject(xml, label, tag, occurrence = 1) {
  let from = 0;
  let li = -1;
  for (let n = 0; n < occurrence; n++) {
    li = xml.indexOf(label, from);
    if (li === -1)
      throw new Error(
        `Rótulo não encontrado: "${label}" (ocorrência ${occurrence})`,
      );
    from = li + label.length;
  }
  const tcClose = xml.indexOf("</w:tc>", li); // fim da célula do rótulo
  const vtc = xml.indexOf("<w:tc", tcClose); // início da célula de valor
  const pEnd = xml.indexOf("</w:p>", vtc); // fim do 1º parágrafo do valor
  if (tcClose === -1 || vtc === -1 || pEnd === -1)
    throw new Error(`Estrutura inesperada perto de "${label}"`);

  const cell = xml.slice(vtc, pEnd);
  const m = cell.match(PLACEHOLDER_RE);
  if (m) {
    const replaced = m[0].replace(/>[^<]*</, `>{${tag}}<`);
    return xml.slice(0, vtc) + cell.replace(m[0], replaced) + xml.slice(pEnd);
  }
  return xml.slice(0, pEnd) + tagRun(tag) + xml.slice(pEnd);
}

function main() {
  const buf = fs.readFileSync(OFICIAL);
  const zip = new PizZip(buf);
  let xml = zip.file("word/document.xml").asText();

  for (const [tag, label] of FIELDS) {
    xml = inject(xml, label, tag);
  }
  // Data pretendida para entrada em operação: existe em 2.10 e 3.10 (FV) —
  // preenche as duas com a mesma data (o form pede em ambas as seções).
  xml = inject(
    xml,
    "Data pretendida para entrada em operação",
    "dataOperacao",
    1,
  );
  xml = inject(
    xml,
    "Data pretendida para entrada em operação",
    "dataOperacao",
    2,
  );

  zip.file("word/document.xml", xml);
  const out = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out);
  console.log(`OK → ${OUT} (${out.length} bytes)`);
  console.log(`campos injetados: ${FIELDS.length} + dataOperacao (2×)`);
}

main();

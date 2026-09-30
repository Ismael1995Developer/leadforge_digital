/**
 * Empacotamento cifrado da exportação do Cofre.
 *
 * Por que não basta a opção `password` do SheetJS: ela produz um ZIP COMUM,
 * com `xl/workbook.xml` legível — é proteção de PLANILHA (impede editar),
 * não criptografia de ARQUIVO. Renomear para `.zip` mostra tudo. Verificado
 * na versão 0.20.3 em uso.
 *
 * O que fazemos: a planilha é gerada em memória e vai para dentro de um ZIP
 * com WinZip AES-256, que 7-Zip, WinRAR e os gerenciadores do Windows e do
 * macOS abrem pedindo senha.
 *
 * Nada toca o disco. Exportação com senhas nunca vira arquivo permanente em
 * texto claro — some junto com o buffer quando a resposta é enviada.
 *
 * Server-only.
 */

import * as archiver from "archiver";
import zipEncrypted from "archiver-zip-encrypted";
import * as XLSX from "xlsx";

// O formato é registrado uma vez por processo; registrar de novo explodiria.
let formatoRegistrado = false;
function registrarFormato(): void {
  if (formatoRegistrado) return;
  archiver.registerFormat("zip-encrypted", zipEncrypted);
  formatoRegistrado = true;
}

/** Planilha XLSX em memória, a partir da matriz já neutralizada. */
export function buildWorkbook(
  rows: Array<Array<string | number>>,
  sheetName = "Cofre",
): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  // Largura confortável por coluna — puramente cosmético, não altera dado.
  sheet["!cols"] = rows[0]?.map(() => ({ wch: 26 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, sheetName.slice(0, 31));
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

/**
 * Empacota o XLSX num ZIP cifrado com AES-256.
 *
 * Devolve um Buffer para a rota responder direto: sem caminho temporário, não
 * há arquivo órfão com segredo caso a requisição falhe no meio.
 */
export async function encryptToZip(options: {
  content: Buffer;
  entryName: string;
  password: string;
}): Promise<Buffer> {
  registrarFormato();

  return new Promise<Buffer>((resolve, reject) => {
    const partes: Buffer[] = [];
    const zip = archiver.create(
      "zip-encrypted",
      // `as never`: a tipagem oficial de archiver não conhece as opções do
      // formato cifrado registrado acima.
      {
        zlib: { level: 9 },
        encryptionMethod: "aes256",
        password: options.password,
      } as never,
    );

    zip.on("data", (parte: Buffer) => partes.push(parte));
    zip.on("end", () => resolve(Buffer.concat(partes)));
    // Erro nunca pode carregar o conteúdo: só a mensagem sobe.
    zip.on("error", (erro: Error) =>
      reject(new Error(`Falha ao cifrar a exportação: ${erro.message}`)),
    );
    zip.on("warning", (erro: Error) => reject(erro));

    zip.append(options.content, { name: options.entryName });
    void zip.finalize();
  });
}

/** Marcador WinZip AES no arquivo — usado nos testes para provar a cifragem. */
export function looksEncrypted(zip: Buffer): boolean {
  return zip.includes(Buffer.from([0x01, 0x99]));
}

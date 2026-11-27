/**
 * Modelo .docx embutido (Anexo E / Anexo F).
 *
 * O arquivo mora em `Front_End/public/doc-templates`. A API em produção sobe
 * com cwd `/app` (`Dockerfile.api`) e antes procurava só
 * `process.cwd()/Front_End/public/...`. A imagem não copiava essa pasta, o
 * `readFile` falhava e o download respondia
 * "Nenhum modelo .docx disponível para este documento."
 *
 * O caminho principal sobe a partir deste módulo
 * (`Back_end/src/lib/projetos` → raiz do repositório), então não depende do
 * diretório de trabalho. O cwd fica só como segundo candidato (dev local).
 */

import path from "node:path";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";

function nomeDeModelo(file: string): string | null {
  if (!file || path.basename(file) !== file) return null;
  if (!file.toLowerCase().endsWith(".docx")) return null;
  return file;
}

function pastaDesteModulo(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

/** Caminhos absolutos do .docx embutido, ou vazio se o nome não é um arquivo. */
export function caminhosModeloEmbutido(file: string): string[] {
  const nome = nomeDeModelo(file);
  if (!nome) return [];
  const relativo = path.join("Front_End", "public", "doc-templates", nome);
  const peloModulo = path.resolve(
    pastaDesteModulo(),
    "..",
    "..",
    "..",
    "..",
    relativo,
  );
  const peloCwd = path.resolve(process.cwd(), relativo);
  return peloModulo === peloCwd ? [peloModulo] : [peloModulo, peloCwd];
}

/** Bytes do modelo embutido, ou null se nenhum candidato existir. */
export async function lerModeloEmbutido(file: string): Promise<Buffer | null> {
  for (const candidato of caminhosModeloEmbutido(file)) {
    try {
      return await fs.readFile(candidato);
    } catch {
      // tenta o próximo candidato
    }
  }
  return null;
}

/**
 * Armazenamento de arquivos em volume (sistema de arquivos).
 *
 * Em produção a app roda em Docker no VPS; o diretório de uploads é um VOLUME
 * persistente montado em UPLOAD_DIR (ver Back_end/infra/docker/docker-compose.yml). Como o
 * container é recriado a cada deploy, NUNCA guardar arquivos fora do volume.
 *
 * Os arquivos não são servidos estaticamente — o download passa por uma rota
 * autenticada que lê do disco (ver /api/painel/projetos/documentos/[id]/download).
 */

import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";

/** Raiz dos uploads. Volume em produção; ./uploads no dev. */
export function uploadRoot(): string {
  return process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");
}

/** Sanitiza o nome do arquivo (mantém extensão, remove caracteres perigosos). */
function safeName(name: string): string {
  const ext = path.extname(name).slice(0, 12);
  const base = path
    .basename(name, path.extname(name))
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 60);
  return `${base || "arquivo"}${ext}`;
}

export interface SavedFile {
  filePath: string; // relativo à raiz (gravar no banco)
  fileName: string; // nome original
  mimeType: string;
  size: number;
}

/** Grava um arquivo sob `subdir` e retorna os metadados (caminho relativo). */
export async function saveUpload(
  file: File,
  subdir: string,
): Promise<SavedFile> {
  const buf = Buffer.from(await file.arrayBuffer());
  const cleanSub = subdir.replace(/[^\w/-]+/g, "_");
  const dir = path.join(uploadRoot(), cleanSub);
  await fs.mkdir(dir, { recursive: true });

  const unique = crypto.randomBytes(6).toString("hex");
  const fileName = safeName(file.name || "arquivo");
  const stored = `${unique}-${fileName}`;
  await fs.writeFile(path.join(dir, stored), buf);

  return {
    filePath: path.posix.join(cleanSub, stored),
    fileName,
    mimeType: file.type || "application/octet-stream",
    size: buf.length,
  };
}

/** Caminho absoluto de um arquivo, com proteção contra path traversal. */
export function resolveUpload(relPath: string): string {
  const root = uploadRoot();
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error("Caminho de arquivo inválido");
  }
  return abs;
}

export async function readUpload(relPath: string): Promise<Buffer> {
  return fs.readFile(resolveUpload(relPath));
}

export async function deleteUpload(relPath: string): Promise<void> {
  try {
    await fs.unlink(resolveUpload(relPath));
  } catch {
    // arquivo já ausente — ignora
  }
}

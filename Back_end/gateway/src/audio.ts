/**
 * Transcodificação de notas de voz via ffmpeg (binário do sistema — instalado
 * na imagem runtime, ver Dockerfile). O navegador grava em webm/opus (Chrome)
 * ou mp4/aac (Safari); o WhatsApp exige ogg/opus para a nota de voz (ptt).
 *
 * ffmpeg autodetecta o formato de entrada pelos bytes (sem precisar de arquivo
 * em disco) — roda inteiramente em memória via pipes stdin/stdout.
 */

import { spawn } from "node:child_process";

const FFMPEG_ARGS = [
  "-hide_banner",
  "-loglevel",
  "error",
  "-i",
  "pipe:0",
  "-vn", // descarta qualquer vídeo/capa embutida
  "-ac",
  "1", // mono
  "-ar",
  "16000", // 16kHz — padrão de nota de voz
  "-c:a",
  "libopus",
  "-b:a",
  "24k",
  "-application",
  "voip",
  "-f",
  "ogg",
  "pipe:1",
];

/** Converte áudio arbitrário (webm/mp4/etc.) para ogg/opus mono 16kHz. */
export function transcodeToOggOpus(input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", FFMPEG_ARGS);
    const chunks: Buffer[] = [];
    let stderr = "";

    proc.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0 && chunks.length > 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(`ffmpeg falhou (code ${code}): ${stderr.slice(0, 300)}`));
      }
    });

    proc.stdin.on("error", () => {
      /* EPIPE se o ffmpeg já morreu — o "close" acima trata o erro real */
    });
    proc.stdin.end(input);
  });
}

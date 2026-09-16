/**
 * Tipos mínimos de `archiver` e `archiver-zip-encrypted`.
 *
 * O pacote `@types/archiver` publicado (8.x) não declara `create` nem
 * `registerFormat`, que é justamente o que usamos — instalá-lo só trocava um
 * erro por outro. Aqui fica declarada a superfície REAL em uso, e nada além
 * dela: qualquer chamada nova a esta biblioteca falha o typecheck até ser
 * declarada aqui de propósito.
 *
 * `encryptionMethod` e `password` não existem no archiver base: vêm do
 * formato registrado pelo `archiver-zip-encrypted`.
 *
 * Mesmo padrão de `leadforge-nodemailer.d.ts`.
 */
declare module "archiver" {
  import type { Readable } from "stream";

  interface ArchiverOptions {
    zlib?: { level?: number };
    encryptionMethod?: "aes256" | "zip20";
    password?: string;
  }

  interface Archiver extends Readable {
    append(source: Buffer | Readable | string, data: { name: string }): this;
    finalize(): Promise<void>;
    on(event: "data", listener: (chunk: Buffer) => void): this;
    on(event: "end" | "close", listener: () => void): this;
    on(event: "error" | "warning", listener: (error: Error) => void): this;
  }

  export function create(format: string, options?: ArchiverOptions): Archiver;
  export function registerFormat(format: string, module: unknown): void;
}

declare module "archiver-zip-encrypted" {
  const format: unknown;
  export default format;
}

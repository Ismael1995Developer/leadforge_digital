/**
 * Versão da aplicação — fonte ÚNICA, o `version` do package.json. Não copie
 * este número pra outro arquivo nem pra uma env var: o import é resolvido em
 * tempo de build (`resolveJsonModule` no tsconfig), sem leitura de disco em
 * runtime, então já acompanha o package.json sozinho.
 */

import pkg from "../../../package.json";

export const APP_VERSION: string =
  typeof pkg.version === "string" && pkg.version ? pkg.version : "unknown";

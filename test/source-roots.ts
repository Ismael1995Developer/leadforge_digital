/**
 * Raízes do código-fonte da aplicação (docs/arquitetura-pastas.md).
 *
 * Testes que varrem "o projeto inteiro" (travas estruturais) precisam olhar
 * todas — varrer só `src/` deixaria Back_end, Front_End e WebSite de fora e a
 * trava passaria sem checar nada.
 */
export const SOURCE_ROOTS = [
  "src",
  "Back_end/src",
  "Front_End/src",
  "WebSite/src",
] as const;

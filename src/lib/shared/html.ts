/**
 * Escape de HTML para interpolar valor EXTERNO (entrada de usuário) dentro
 * de HTML confiável já escrito pelo próprio sistema — nunca aplicar no HTML
 * estrutural em si, só no valor interpolado. `&` precisa vir primeiro: as
 * outras substituições introduzem `&` novos (ex.: `<` → `&lt;`), que uma
 * troca de `&` feita depois re-escaparia (`&lt;` → `&amp;lt;`).
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

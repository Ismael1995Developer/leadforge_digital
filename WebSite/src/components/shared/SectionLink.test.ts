/**
 * Trava: nenhum link público com "#" na URL (`/#contato`, `#planos`). O
 * fragmento ia para a barra de endereço e para os links compartilhados.
 * Seção da página vai por `<SectionLink section="...">`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
// Tudo que renderiza o site público: rotas em Front_End/src/app e o código das duas
// áreas de interface (o painel sai pelo filtro FORA, abaixo).
const PASTAS = [
  "Front_End/src/app",
  "Front_End/src/components",
  "WebSite/src/components",
  "WebSite/src/content",
  "WebSite/src/features",
];
// Painel e `_dev` (pasta privada do Next: nunca vira rota) não são o site
// público. Caminho normalizado para "/" — no Windows vem com "\".
const FORA = [/\/\(panel\)\//, /\/components\/panel\//, /\/_dev\//];

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.(tsx?|mdx?)$/.test(nome) && !/\.test\./.test(nome)
      ? [caminho]
      : [];
  });
}

describe("site público sem âncora na URL", () => {
  it("nenhum href aponta para /caminho#secao ou #secao", () => {
    const achados: string[] = [];
    const link = /href\s*[=:]\s*\{?\s*["'`](\/[\w/-]*)?#[a-z][\w-]*["'`]/gi;
    for (const pasta of PASTAS) {
      for (const arquivo of arquivos(join(RAIZ, pasta))) {
        const caminho = arquivo.split("\\").join("/");
        if (FORA.some((re) => re.test(caminho))) continue;
        const texto = readFileSync(arquivo, "utf8");
        for (const m of texto.matchAll(link)) {
          achados.push(`${relative(RAIZ, arquivo)}: ${m[0]}`);
        }
      }
    }
    expect(achados).toEqual([]);
  });
});

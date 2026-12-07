/**
 * Importações de CSS só por efeito colateral (`import "../styles/globals.css"`,
 * `import "yet-another-react-lightbox/styles.css"`).
 *
 * A partir do TypeScript 6, `noUncheckedSideEffectImports` vem ligado por
 * padrão: o import de um arquivo sem declaração de tipo vira erro TS2882.
 * O Next empacota o CSS; aqui só dizemos ao TypeScript que o módulo existe.
 *
 * O projeto não usa CSS modules (`*.module.css`). Se passar a usar, eles
 * continuam tipados pela declaração do próprio Next.
 */
declare module "*.css";

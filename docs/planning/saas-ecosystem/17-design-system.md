# 17 — Design system

A identidade visual já está no Tailwind do `Front_End` (`Front_End/tailwind.config.js`). Este arquivo registra essa fonte. Não propõe outra paleta.

O site Astro não importa os componentes do painel (`docs/padroes-de-reuso.md`). O ERP Jurídico está em outro repositório. Compartilhar visual com ele é alinhamento de marca, não um pacote único de código nesta etapa.

## Tokens — EXISTENTE

Comentário do próprio config: navy é autoridade, laranja é energia do CTA, ciano é detalhe técnico.

| Token | Papel | Onde |
| --- | --- | --- |
| `navy` (50–950), `brand.navy` `#123A63` | Superfície institucional, texto forte | `tailwind.config.js` |
| `orange` (50–950), `brand.orange` `#FF7A1A` | Ação principal | o mesmo arquivo; `Button` `primary` usa `bg-orange-500` |
| `cyan`, `brand.cyan` `#00B8D9` | Ícone e detalhe | o mesmo arquivo |
| `teal` | Selo e indicador | o mesmo arquivo |
| `background`, `foreground`, `card`, `muted`, `destructive`, `border`, `ring` | Tema via CSS variables | `hsl(var(--…))` |
| Fonte | Montserrat local | `Front_End/src/app/layout.tsx` (`next/font/local`) |
| Tema | Classe `dark` | `darkMode: "class"` e `ThemeToggle` (claro, escuro, sistema) |

Espaçamento, raio e sombra seguem a escala do Tailwind já usada nos primitivos (`rounded-lg` no botão, `shadow-lg` na ação principal). Não inventar uma escala paralela de 4 px. Elevação: repouso sem sombra extra, cartão com borda, ação principal com sombra, modal acima. **PROPOSTA** apenas como regra de uso, não como token novo.

## Tema claro e escuro — EXISTENTE no painel

O painel tem `ThemeToggle`. O comentário do Tailwind diz que o site de marketing fica claro. Telas novas do SaaS no Next seguem os dois temas, como `docs/padroes-ux-ui.md` já exige. Página pública de preço pode permanecer clara, alinhada ao site.

## ERP Jurídico — PROPOSTA de marca, DEPENDE DE AUDITORIA da UI dele

Não foi medida a paleta do `legispro`. Até essa auditoria, não se afirma que o produto jurídico já usa navy e laranja.

Quando houver tela nova lá, a proposta é:

- Mesma família de cor e a mesma fonte, se não quebrar o site piloto que continua no outro repositório.
- Menos gradiente de campanha (`gradient` do `Button`) dentro de processo, prazo e peça.
- Densidade mais quieta: um CTA por bloco, selo de status com texto, nenhum contador promocional sobre o processo.
- O laranja continua para a ação principal. Estado de prazo usa ícone mais texto, não só cor.

Isso não une os códigos. Cada repositório mantém os próprios componentes até existir um motivo real para extrair pacote compartilhado. **FUTURA** essa extração.

## Microinteração — EXISTENTE com limite

`Button` já tem transição curta e `active:scale-95`. Número animado existe (`AnimatedNumber`) e não deve contar dinheiro nem cota: cota mostra o inteiro que o servidor mandou. Movimento respeita `prefers-reduced-motion` nas telas novas. **PROPOSTA** essa última frase. Não foi verificado se o painel inteiro já a cumpre. É hipótese de auditoria, não defeito medido nesta passagem.

## Ícones — EXISTENTE

`lucide-react` já é a biblioteca do `ThemeToggle` e do padrão de reuso. Ícone decorativo leva `aria-hidden`. Ícone que é o botão leva `aria-label`. Não adicionar outro pacote de ícones.

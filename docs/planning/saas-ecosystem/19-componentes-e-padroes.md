# 19 — Componentes e padrões

Catálogo vivo: `docs/padroes-de-reuso.md` (observado em 2026-10-27; conferir no código antes de usar). Esta página diz o que o SaaS reutiliza e o que ainda não é componente.

Peça nova só depois da segunda ocorrência, no lugar compartilhado (`ui/` ou `panel/shared/`), não dentro da tela do plano.

## Reutilizar no Next — EXISTENTE

| Necessidade | Peça | Nota para o SaaS |
| --- | --- | --- |
| Botão | `Button` | `primary`, `outline`, `ghost`, `destructive`. Uma primária por bloco |
| Cartão de plano | `Card` | Comparador é composição de cards, não componente novo no primeiro uso |
| Selo Free, promoção, pago | `Badge` | O texto diz o estado. Cor sozinha não basta |
| Tabela de módulos | `Table`, `DataTable` | Rolagem dentro da tabela no celular |
| Modal de confirmação acessível | `Dialog` (Radix) | Preferir este em tela nova |
| Modal já espalhado no painel | `panel/Modal` | **EXISTENTE** e com lacuna de foco; ver [20-acessibilidade-e-responsividade.md](20-acessibilidade-e-responsividade.md) |
| Campo | `Input`, `Textarea`, `Label` | Rótulo sempre visível |
| Moeda | `CurrencyField` | Preço exibido, não editável pelo cliente |
| Data | `DateShortcuts` | Vencimento e fim da promoção |
| Carregando | `Skeleton`, `ProductSkeleton` | Reserva a altura |
| Aviso | `toast()` do `sonner` | Já é o padrão do painel |
| Dica | `Tooltip` | Também abre por teclado |
| Menu | `DropdownMenu` | Tema e ações secundárias |
| Busca de comando | `Command` | Atalho de tela, não catálogo de preço |
| Barra de cota | `ProgressBar` | Percentual do servidor; texto com o número real |
| Página do painel | `PanelPage`, `PanelShell` | Admin de planos mora no painel |
| Tema | `ThemeToggle` | Claro, escuro, sistema |
| Ícone | `lucide-react` | Sem pacote novo |
| Classe | `cn()` | Sem concatenar string à mão |

Não há `Select` em `Front_End/src/components/ui/`. Lista curta pode usar `DropdownMenu` ou o select nativo com `Label`. Um `Select` compartilhado é **PROPOSTA** só quando a segunda tela precisar. Não instalar biblioteca para isso: Radix já está no projeto.

Stepper de onboarding é **PROPOSTA**. Na primeira tela, uma lista ordenada com `aria-current` basta. Vira componente em `panel/shared/` se o Hub ou o ERP repetir o mesmo marcador.

Estado vazio compartilhado é recomendação futura do padrão de UX, não uma peça pronta. **FUTURA** até a segunda ocorrência.

## Estados de componente — EXISTENTE no `Button` e nos campos

| Estado | Padrão |
| --- | --- |
| Repouso | Variante do `Button` ou borda do `Input` |
| Hover | Já nas variants; não depender só de hover no celular |
| Foco | `focus-visible:ring-2` no `Button`. Não remover |
| Desabilitado | `disabled:opacity-50` e `pointer-events-none` |
| Enviando | `disabled` mais texto "Salvando…" ou `aria-busy` |
| Erro | `aria-invalid` no campo e texto de correção ligado por `aria-describedby` |

Toasts: sucesso e erro no fim da ação. Erro de formulário fica no campo, não só no toast.

## Layouts — PROPOSTA de uso, EXISTENTE a técnica

- Largura estreita primeiro. `sm:`, `md:` e `lg:` só acrescentam.
- Desktop: comparador em três cards. Tablet: três cards empilhados ou em duas colunas se a leitura do preço continuar inteira. Celular: um card por vez, na ordem Free, Plus, Premium, com o preço visível sem rolar a página inteira para achar o botão.
- Admin de catálogo: tabela no desktop, cartões-resumo no celular se a tabela exigir rolagem nos dois eixos. Rolagem de um eixo dentro da tabela é aceitável.

## Site público — EXISTENTE à parte

Preço no Astro usa os componentes do `WebSite`, não os do `Front_End`. Botão de lead já existe (`LeadCtaButton`, `SitePackageCtaButton`). A página de planos do SaaS, se nascer no site, segue esse conjunto e aponta para o cadastro no Next. Não copiar o `Button` do painel para dentro do Astro.

## Confirmação destrutiva — EXISTENTE de forma irregular

O padrão de UX registra, em 2026-10-29, `window.confirm` em muitos pontos e modais próprios em outros. Tela nova de cancelar plano não usa `window.confirm`. Usa `Dialog` ou `panel/Modal`, com o alvo nomeado e o foco inicial em Cancelar. Extrair um `ConfirmDialog` único continua **FUTURA**, como feature própria, não como parte do M1.

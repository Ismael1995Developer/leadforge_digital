# 20 — Acessibilidade e responsividade

Alvo já escrito em `docs/padroes-ux-ui.md`: **WCAG 2.2 AA**. O teste automático atual (`e2e/accessibility.spec.ts`, axe) cobre regras 2.1 AA. Os critérios novos da 2.2 ficam para conferência manual até o spec incluir `wcag22aa`. Isso é **EXISTENTE** como política e como lacuna conhecida, não como auditoria completa do painel nesta passagem.

Nenhuma tela do SaaS foi aberta no navegador aqui. O que segue separa evidência de documento ou código e hipótese não medida.

## Evidências

| Achado | Onde | Efeito no SaaS |
| --- | --- | --- |
| Foco visível no `Button` | `buttonVariants`, `focus-visible:ring-2` | Manter. Não desenhar botão sem essa classe |
| Modal do Radix prende foco | `docs/padroes-ux-ui.md` cita `ui/Dialog` | Usar em cancelamento, contratação e descarte de rascunho |
| `panel/Modal` fecha com Esc e tem rótulo no fechar, sem `role="dialog"`, sem `aria-modal` e sem prisão de foco | o mesmo documento, 2026-10-29, `Modal.tsx` | Tela nova de plano não aumenta esse uso. Correção do modal antigo é feature própria |
| `window.confirm` em dezenas de telas | o mesmo documento, 2026-10-29 | Cancelar pacote não nasce nesse padrão |
| Alvo de toque mínimo 24×24 CSS px | regra 17 do padrão (WCAG 2.2, 2.5.8) | `Button` `sm` tem `h-9` (36 px). Ícone `h-11` |
| Tema claro e escuro no painel | `ThemeToggle`, `darkMode: "class"` | Telas SaaS no Next nos dois temas |
| Barra com `progressbar` | `ProgressBar` | Cota usa essa peça e um texto com o valor, porque a largura não é o número quando passa de 100% |
| Contraste "mínimo 4,5:1 e 3:1" | regra 15 do padrão | Obrigatório nas telas novas. Esta passagem não mediu pares de cor |
| Site de marketing sempre claro | comentário em `tailwind.config.js` | Página pública de preço pode ficar clara |

## Hipóteses (não medidas aqui)

- Texto `orange-700` sobre fundo claro e texto branco sobre `orange-500` (`#FF7A1A`) podem falhar ou passar conforme o tamanho e o fundo. Medir nos dois temas antes de tratar o comparador de planos como pronto.
- Ícones clicáveis fora do `Button` podem estar abaixo de 24 px. Não houve varredura de todas as telas.
- O painel pode não respeitar `prefers-reduced-motion` em todas as animações (`active:scale-95`, `AnimatedNumber`).
- O fluxo por token (proposta, contrato, cobrança) pode não estar no spec de axe. Estender o spec é recomendação futura do padrão de UX, não tarefa desta documentação.

## Regras para as telas do ecossistema — PROPOSTA

- Tudo que o mouse faz, o teclado faz. Esc fecha dialog. O foco volta para quem abriu.
- Erro de campo é anunciado (`aria-invalid`, `aria-describedby`). Erro de envio usa `role="alert"` ou o toast, que já é anunciado pelo `sonner` se a configuração atual o for. Conferir na feature, não assumir.
- Status de plano é texto: "Free", "Benefícios até 12 fev", "Plus". O `Badge` não depende só da cor.
- Comparador no celular não esconde o preço atrás de um gesto horizontal obrigatório.
- Tabela de admin rola no contêiner, não a página inteira, a partir de 360 px de largura.
- Tour de primeiro acesso não prende o foco numa sequência sem botão de pular.
- Conteúdo jurídico não usa o mesmo cabeçalho promocional do comparador de preços.

## Como verificar quando houver tela

O padrão de UX já pede: navegador, claro e escuro, celular e desktop, só teclado, e `npm run test:a11y` se a página entrar no spec. Se a feature não for vista no navegador, o relatório diz isso. Esta documentação não substitui essa verificação.

## Responsivo — PROPOSTA de critério de aceite

| Largura | O que precisa funcionar |
| --- | --- |
| 360 px | Cadastro, comparador com preço legível, lista do Hub, aviso de cota |
| 768 px | Mesmas tarefas, filtros da listagem visíveis sem cobrir o título |
| 1280 px | Admin de versões com a trilha ao lado ou logo abaixo, sem perda do botão publicar |

Não há layout específico de relógio ou de aplicativo nativo. **FUTURA** qualquer casca fora do navegador.

# Padrão de UX/UI — LeadForge

Vale para toda tela **nova ou alterada** do painel (`Front_End`), das páginas
por token e do site (`WebSite`). Complementa, sem repetir:

- `docs/padroes-de-reuso.md`: catálogo de componentes e onde a peça nova mora;
- `Front_End/CLAUDE.md` e `WebSite/CLAUDE.md`: stack e regras da área;
- `CLAUDE.md`: "Mudança de UI não se dá por concluída sem ver funcionando no
  navegador" (continua valendo e não é repetida aqui).

Alvo de acessibilidade: **WCAG 2.2 AA**. O teste automatizado atual
(`e2e/accessibility.spec.ts`, axe) cobre as regras 2.1 AA; os critérios
novos da 2.2 (foco não encoberto, alvo mínimo de toque, arrastar com
alternativa) são conferidos à mão.

## Obrigatório

### Reuso e consistência

1. **Procure antes de criar.** Componente novo só depois de conferir o
   catálogo de `docs/padroes-de-reuso.md` e buscar no código. Variação vira
   `variant`/prop do componente existente.
2. **Mesma ação, mesma peça, em todos os módulos** (CRM, WhatsApp,
   propostas, tarefas, financeiro…): botão é `Button`, modal do painel é
   `panel/Modal`, página do painel abre com `PanelPage`, aviso é `toast()` do
   `sonner` (já dependência), carregando é `Skeleton`. Mesmo verbo para a
   mesma ação ("Salvar", "Excluir", "Cancelar").
3. **Nenhuma biblioteca visual nova** sem mostrar que nada do projeto resolve
   (Radix, `class-variance-authority`, Tailwind, `sonner`, `lucide-react` já
   estão lá). Justificativa no plano da feature.
4. **Cores e espaçamentos pelos tokens do Tailwind/tema**, nunca hex solto no
   componente. Tela nova funciona no tema claro e no escuro (`ThemeToggle`).

### Layout e responsividade

5. **Mobile-first.** Classes base valem para a tela estreita; `sm:`/`md:`/`lg:`
   acrescentam. Sem rolagem horizontal na página a 360 px; tabela larga rola
   dentro do próprio contêiner.
6. **Hierarquia visual:** um título por página, ação principal destacada
   (`Button` `primary`) e as secundárias em `outline`/`ghost`. No máximo uma
   ação primária por bloco.
7. **Sem layout shift:** reserve o espaço do que carrega depois (`Skeleton`
   com a altura do conteúdo final; imagem com `width`/`height` ou
   `next/image`; fonte por `next/font`, como em `Front_End/src/app/layout.tsx`).

### Estados e feedback

8. **Toda tela que busca dados trata quatro estados:** carregando
   (`Skeleton`), vazio (texto que diz o que fazer, com a ação de criar quando
   couber), erro (mensagem compreensível + tentar de novo; nunca stack nem
   JSON cru) e sucesso.
9. **Toda ação tem retorno:** botão desabilitado e com indicação de progresso
   enquanto envia (evita duplo clique); `toast()` de sucesso ou erro no fim.
   O backend continua idempotente (`CLAUDE.md`); o botão desabilitado é
   conforto, não proteção.
10. **Ação destrutiva** (excluir, cancelar contrato, revogar acesso,
    desconectar WhatsApp) pede confirmação que nomeia o alvo e a consequência,
    com o botão de confirmar em `variant="destructive"` e o foco inicial em
    "Cancelar". Quando o domínio permitir, prefira desfazer a confirmar.

### Formulários

11. **Validação clara:** a mensagem aparece junto ao campo, diz como corrigir
    e é anunciada a leitores de tela (`aria-invalid` + `aria-describedby`).
    Regra de campo vem do mesmo schema Zod do backend quando possível; a tela
    pode validar antes, mas o servidor sempre valida de novo.
12. Todo campo tem `Label` associado; placeholder não substitui rótulo.
    Campo de moeda é `CurrencyField`; data com atalho é `DateShortcuts`.

### Acessibilidade e teclado

13. **Tudo que funciona com mouse funciona com teclado:** ordem de Tab
    lógica, Enter/Espaço acionam, Esc fecha modal e menu. Elemento clicável é
    `button` ou `a`, não `div` com `onClick`.
14. **Foco sempre visível** (o `Button` já traz `focus-visible:ring-2`); não
    remova o anel de foco. Modal novo prende o foco e o devolve a quem abriu:
    o `Dialog` do Radix (`ui/Dialog`) já faz isso; não reimplemente. O
    `panel/Modal` fecha com Esc, mas ainda não prende o foco (ver
    "Recomendações futuras").
15. **Contraste** mínimo 4,5:1 para texto e 3:1 para ícones e bordas de
    controle, nos dois temas. Cor nunca é o único sinal de status: o `Badge`
    leva texto.
16. Ícone sozinho como botão tem `aria-label`. Mudança de conteúdo
    importante (erro, item salvo) é anunciada (`role="alert"`/`aria-live`).
17. Alvo de toque com pelo menos 24 × 24 px (WCAG 2.2, 2.5.8).

### Como verificar

- No navegador, nos temas claro e escuro, em largura de celular e de desktop.
- Só com o teclado: percorrer a tela, abrir e fechar o modal, enviar o
  formulário.
- `npm run test:a11y` quando a mudança atinge páginas cobertas pelo spec. O
  E2E usa o `.env` real: siga a regra de interceptar envio de
  `docs/politica-de-validacao.md` ("SMTP e testes de segurança").
- Se não deu para ver no navegador, o relatório diz isso explicitamente.

## Recomendações futuras (não bloqueiam entrega)

- **Confirmação compartilhada.** Em 2026-10-29, 34 componentes do painel
  usam `window.confirm` e ao menos cinco têm um modal de confirmação próprio
  (`ClienteDetail`, `BoltenActionsPanel`, `FinanceiroPanel`, `StageControl`,
  `StageDialogs`). Pela regra de extração de `docs/padroes-de-reuso.md`, isso
  deve virar um `ConfirmDialog` em `panel/shared/`. Feature própria; até lá,
  tela nova usa um dos modais existentes ou `panel/Modal`.
- **Foco no `panel/Modal`.** Em 2026-10-29 `Front_End/src/components/panel/Modal.tsx`
  trata Esc (`:37`) e tem `aria-label` no fechar (`:61`), mas não tem
  `role="dialog"`, `aria-modal` nem prisão de foco. Como é o modal de mais de
  50 telas, a correção (ou a troca da base pelo `Dialog` do Radix) é uma
  feature própria, com verificação no navegador.
- Estender `e2e/accessibility.spec.ts` às telas principais do painel e às
  tags `wcag22aa`.
- Componente compartilhado de estado vazio, se o mesmo bloco aparecer pela
  segunda vez.

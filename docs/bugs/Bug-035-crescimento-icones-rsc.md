# Bug-035 — Gestão SaaS › Crescimento cai em produção (ícone passado a componente de cliente)

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido no código                                                |
| Gravidade   | S2                                                                 |
| Tipo        | Defeito antigo                                                     |
| Área        | Front_End                                                          |
| Branch      | `fix/bug-035-crescimento-icones-rsc`                               |
| Aberto em   | 2026-11-17                                                         |
| Relacionado | Feature-038 (Growth Engine), `TabBar` (Feature-019)                |

## 1. Relato

O dono abriu `/dashboard/saas/crescimento` em produção e a página deu erro.
Log técnico (17/11/2026 17:57, `scope: next`, `action: request-error`, GET):

```
Error: Functions cannot be passed directly to Client Components unless you
explicitly expose it by marking it with "use server". ...
  {$$typeof: ..., render: function, displayName: ...}
```

Toda a área Crescimento (Visão geral, Indicações, Promoções, Anúncios,
Resultados, Ideias) usa o mesmo layout, então nenhuma aba abre. Não tem
contorno.

## 2. Reprodução

Teste novo `Front_End/src/app/(panel)/dashboard/saas/crescimento/layout.test.tsx`:
renderiza o layout (componente de servidor), acha o `TabBar` e confere que
nenhum valor dos itens é um componente (função ou objeto `forwardRef`/`memo`).

```
antes:  × só passa ao TabBar (cliente) valores serializáveis, nunca um componente
        AssertionError: Visão geral.icon: expected true to be false
depois: ✓ (com os 3 testes do TabBar)
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Mensagem do log | `{$$typeof, render: function, displayName}` é a forma de um componente `forwardRef`, que é como o lucide exporta os ícones |
| `crescimento/layout.tsx` | Sem `"use client"`; monta `ABAS` com `icon: LayoutGrid` etc. e passa para `<TabBar items={ABAS}>` |
| `components/ui/TabBar.tsx` | `"use client"`; `icon?: ElementType` desenhado como `<Icon />` |
| Outros usos do `TabBar` | `SaasTabs.tsx`, que é de cliente (não quebrava) |
| Build e testes | Não pegam: o erro só acontece ao serializar a árvore do servidor na requisição |

## 4. Causa raiz

`Front_End/src/app/(panel)/dashboard/saas/crescimento/layout.tsx` é componente
de servidor e passava o **componente** do ícone (`icon: LayoutGrid`) como prop
para `TabBar`, que é componente de cliente. Props que atravessam a fronteira
servidor → cliente precisam ser serializáveis; componente não é. A API do
`TabBar` (`icon?: ElementType`) convidava o erro, porque só funciona quando
quem chama também é de cliente.

## 5. Correção

- `TabBar` recebe o ícone **já renderizado** (`icon?: ReactNode`) e só o
  exibe. Elemento JSX é serializável.
- O layout de Crescimento passa `<LayoutGrid className="h-3.5 w-3.5"
  aria-hidden="true" />` (mesma classe e `aria-hidden` que o `TabBar` aplicava).
- `components/panel/saas/SaasTabs.tsx` (abas da Gestão SaaS) também usa o
  `TabBar`. Por ser de cliente, não quebrava, mas passa a enviar o ícone
  renderizado para seguir a API nova.
- Visual idêntico nas duas barras de abas.

## 6. Alcance

- Varredura de componentes de servidor em `Front_End/src/app` com `icon:
  Componente`: `diagnostico`, `google-ads-mcp`, `portfolio/sections/About` e
  `sobre` desenham o ícone no próprio servidor (`<Icon />`) e não o passam para
  cliente; não são afetados.
- Sem dado afetado; nada a reparar.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-17 | Relato do dono, causa raiz achada, teste que reproduz e correção | — |

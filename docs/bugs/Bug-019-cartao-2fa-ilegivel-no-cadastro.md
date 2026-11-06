# Bug-019 — Cartão de 2FA ilegível no painel do cadastro

| Campo       | Valor                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | Corrigido no código                                           |
| Gravidade   | S3                                                            |
| Tipo        | Defeito nesta feature                                         |
| Área        | Front_End                                                     |
| Branch      | `feat/feature-013-cadastro-free`, sem commit                  |
| Aberto em   | 2026-11-05                                                    |
| Relacionado | Feature-013 (013.3)                                           |

## 1. Relato

Em `/cadastro/painel`, o título "Verificação em duas etapas" não aparecia e a
descrição quase sumia. Justamente o caminho recomendado (ativar o 2FA) ficava
sem leitura; só o botão laranja era visível.

## 2. Reprodução

Captura do Chromium em 1280 px na homologação. Teste de componente
`Front_End/src/app/cadastro/painel/CadastroPainel.test.tsx`: o título não
estava dentro de uma superfície escura (falha antes, passa depois).

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Antes | título `text-white` sobre fundo branco; descrição `text-navy-100/50` sobre branco |
| Depois (axe) | título legível; resta a descrição `text-xs` do próprio cartão a 4,21:1 (mínimo 4,5:1), a mesma do `/dashboard/conta` |

## 4. Causa raiz

`SegurancaCard` foi feito para o painel escuro, com cores fixas. O
`CadastroPainel` o reutiliza sobre `bg-background` claro.

## 5. Correção

`CadastroPainel` envolve o cartão em `rounded-2xl bg-navy-950`, a mesma
superfície do painel. O componente compartilhado e o `/dashboard/conta` não
mudaram.

## 6. Alcance

O 4,21:1 da descrição pequena era do componente compartilhado e também
aparecia no painel da agência. Em 2026-11-06 o `SegurancaCard` passou a usar
`text-navy-100/60` nessa linha (5,4:1) e em "Código manual:" (era /40, 3,2:1),
e o botão **Concluir** passou a texto navy sobre o verde (5,1:1; era branco,
3,5:1). Axe sem violação nas etapas de configuração e de códigos.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-05 | Visto na homologação, teste de regressão e correção | — |
| 2026-11-06 | Contraste do texto pequeno, do "Código manual:" e do Concluir | — |

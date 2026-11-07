# Bug-018 — Hub não atualizava a tela depois do aceite e da decisão

| Campo       | Valor                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | Corrigido no código                                           |
| Gravidade   | S3                                                            |
| Tipo        | Defeito nesta feature                                         |
| Área        | Front_End                                                     |
| Branch      | `feat/feature-013-cadastro-free`, sem commit                  |
| Aberto em   | 2026-11-05                                                    |
| Relacionado | Feature-014                                                   |

## 1. Relato

Na homologação autenticada (Chromium, `leadforge_test`), o titular aceitou o
convite e viu "Convite aceito.", mas a tela continuou com o formulário do
convite e sem projetos. Depois de aprovar ou pedir ajuste, a decisão também
não aparecia. Recarregar a página mostrava o estado certo.

## 2. Reprodução

Teste de componente `Front_End/src/app/hub/HubPainel.test.tsx`, casos "depois
de aceitar o convite…" e "depois de decidir…": falhavam com "Unable to find
an element with the text: Cliente A" e "/Versão 1: aprovada/".

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Navegador antes | "Convite aceito." com o formulário e a lista vazia |
| Teste antes | 2 falhas de 7 |
| Teste depois | 7 de 7 |
| Navegador depois | cliente e projetos após o aceite; "Versão 1: ajustes pedidos" e "Versão 1: aprovada" sem recarregar, 1280 e 360 px |

## 4. Causa raiz

`HubPainel` guarda os dados em `useState(initial)`. O aceite e a decisão
chamavam `router.refresh()`: o servidor devolve um `initial` novo, mas o
`useState` ignora a prop depois da montagem.

## 5. Correção

Depois do sucesso, o painel chama o `reload()` que já existia (GET
`/api/hub/projetos`) e só então anuncia o resultado. `useRouter` saiu do
componente. Nenhuma rota mudou.

## 6. Alcance

Só `HubPainel`. Sem dado gravado afetado: o servidor sempre gravou certo.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-05 | Reproduzido na homologação, teste de regressão e correção | — |

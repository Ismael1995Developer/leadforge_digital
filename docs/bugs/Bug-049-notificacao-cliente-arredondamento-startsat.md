# Bug-049 — Notificação do cliente some por até 1 ms depois de criada

| Campo       | Valor                                                        |
| ----------- | ------------------------------------------------------------ |
| Status      | Aberto                                                       |
| Gravidade   | S4                                                           |
| Tipo        | Intermitente                                                 |
| Área        | Back_end                                                     |
| Branch      | ainda não criada                                             |
| Aberto em   | 2026-12-26                                                   |
| Relacionado | Feature-078 (apareceu no gate; módulo não alterado por ela)  |

## 1. Relato

No `make check` da Feature-078, "ler todas marca só as pendentes da pessoa e é
idempotente" (`saas-client-notifications/repository.integration.test.ts`)
devolveu 1 em vez de 2.

## 2. Reprodução

Não é determinística: 1 falha em 2 suítes completas; isolado, 7 de 7 verdes.

## 3. Evidências

| Verificação                                              | Resultado            |
| -------------------------------------------------------- | -------------------- |
| `now()` convertido para `timestamp(3)`, 100.000 amostras | 48,7% arredondam para cima |
| Diff da Feature-078 em `lib/saas-client-notifications`   | vazio                |

## 4. Hipótese

`startsAt` usa `@default(now())`, que o Postgres arredonda para o milissegundo
mais próximo. O `Date` do Node trunca. A notificação pode nascer até 1 ms à
frente do `now` da leitura, e o filtro de janela (`windowWhere`) a exclui.
Falta provar com um teste que force o instante.

## 5. Correção

Pendente. Caminho provável: gravar `startsAt` com o relógio da aplicação.

## 6. Alcance

Para o cliente, a notificação aparece na leitura seguinte. Outras colunas com
`@default(now())` comparadas com `new Date()` podem ter o mesmo efeito.

## 7. Andamento

| Data       | O que aconteceu           | PR |
| ---------- | ------------------------- | -- |
| 2026-12-26 | Registrado como pendência | —  |

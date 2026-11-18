# Bug-037 — Teste intermitente: contratação simultânea de complemento devolve erro variável

| Campo       | Valor                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Status      | Aberto (pendência registrada; decisão do dono)                                                     |
| Gravidade   | S4 — só o código do erro varia; a garantia "uma contratação" vale nos dois casos                   |
| Tipo        | Intermitente (corrida intrínseca, existe na `main`)                                                |
| Área        | Back_end (`lib/saas-billing`)                                                                      |
| Branch      | —                                                                                                  |
| Aberto em   | 2026-11-18                                                                                         |
| Relacionado | Feature-042.3 (`6f75ebf6`, unidades do mesmo extra), achado no gate do Bug-036                     |

## 1. Relato

No `make check` do Bug-036 (que não toca a cobrança), falhou
`self-service.integration.test.ts`, no caso "complementos (D26) › cancelar antes
da cobrança desfaz o agendamento; duas contratações simultâneas geram uma".

## 2. Reprodução

```
npx vitest run Back_end/src/lib/saas-billing/self-service.integration.test.ts -t "duas contratações simultâneas"
→ 5 rodadas isoladas: 4 passam, 1 falha
expected SaasBillingError { code: "QUOTE_MISMATCH" } to match { code: "ADDON_ALREADY_CONTRACTED" }
```

## 3. Causa raiz

Duas guardas independentes protegem a contratação:

1. `verifyChangeQuote` (`change-service.ts:343`) refaz a cotação **fora** da
   transação e compara o hash.
2. Dentro da transação, com a trava da assinatura, `changes.ts:445` recusa com
   `ADDON_ALREADY_CONTRACTED`.

Na corrida, há dois desfechos:

- **A contratação A grava antes de a B conferir a cotação:** a cotação refeita
  muda e a B cai na guarda 1 (`QUOTE_MISMATCH`).
- **A B confere antes:** ela passa e cai na guarda 2 (`ADDON_ALREADY_CONTRACTED`).

Nos dois casos, **só uma contratação é criada** (o teste confirma e passa
nessa parte). Só o código do erro varia. Desde a 042.3 a cotação depende das
unidades vivas, e por isso o primeiro desfecho passou a existir.

## 4. Opções (decisão do dono, área financeira)

- **A.** O teste passa a aceitar os dois códigos de recusa (409) e mantém a
  verificação de "exatamente uma". Muda só o teste.
- **B.** `verifyChangeQuote` checa "já contratado no máximo" antes do hash, e o
  segundo clique sempre recebe a mensagem mais clara. Muda o código da cobrança
  e exige teste e plano curto.

Até a decisão, o teste pode falhar no CI em cerca de 1 de cada 5 execuções, sem
relação com o PR em que aparecer.

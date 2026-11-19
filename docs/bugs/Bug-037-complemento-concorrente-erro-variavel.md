# Bug-037 — Teste intermitente: contratação simultânea de complemento devolve erro variável

| Campo       | Valor                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Status      | Corrigido (opção B, escolhida em 2026-11-18)                                                       |
| Gravidade   | S4 — só o código do erro varia; a garantia "uma contratação" vale nos dois casos                   |
| Tipo        | Intermitente (corrida intrínseca, existe na `main`)                                                |
| Área        | Back_end (`lib/saas-billing`)                                                                      |
| Branch      | `fix/bug-037-complemento-concorrente`                                                              |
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

**Decisão (2026-11-18):** opção **B**. O dono pediu a melhor; a B corrige o
sistema (o cliente recebe a mensagem certa) em vez de só afrouxar o teste.

## 5. Correção

- A recusa "complemento já contratado no máximo" virou o helper
  `liveAddonUnits` (`changes.ts`). A transação continua usando o helper, com a
  trava da assinatura, e agora a cotação (`buildChangeQuote`) também. Por isso
  a conferência da cotação recusa **antes** do hash.
- O desfecho da corrida passa a ser um só, `ADDON_ALREADY_CONTRACTED`:
  - se o 1º clique grava antes de o 2º conferir, a cotação refeita recusa;
  - se o 2º confere antes, a transação recusa.
- **Mudança de comportamento:** pedir a cotação de um extra que já está no
  máximo responde 409 `ADDON_ALREADY_CONTRACTED` (antes a cotação saía e só o
  pedido recusava). A tela já esconde "Contratar" nesse caso. Com a tela
  desatualizada, `FlowExtras` agora mostra "Atualize a página" em vez de "Tente
  de novo".
- O 2º clique simultâneo continua sem criar nada a mais.

## 6. Testes

- Novo, determinístico: "Bug-037: 2º clique com a cotação de antes recebe 'já
  contratado'". As duas cotações saem antes, a 1ª contratação grava e a 2ª
  confirma depois.
  - Sem a correção: `QUOTE_MISMATCH` (reproduz o bug).
  - Com a correção: passa.
- Dois testes antigos esperavam que a cotação de um extra já no máximo saísse
  normalmente. Passaram a esperar a recusa na cotação, com o mesmo código.
- `self-service.integration` passou 6 de 6 rodadas, onde antes falhava cerca de
  1 em 5.
- Área de cobrança SaaS inteira em série: 549 de 549.
- Telas do Flow: 76 de 76.

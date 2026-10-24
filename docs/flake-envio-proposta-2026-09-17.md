# Falha intermitente: 2 e-mails num envio concorrente de proposta

**Data:** 2026-09-17
**Situação:** pendência aberta. Não corrigida, não contornada, não silenciada.

## O que aconteceu

Numa execução completa do `make check` (log `check19`, 377 arquivos, 495s), um
único teste falhou:

```
FAIL Back_end/src/lib/propostas/repository.send-email.integration.test.ts
  > sendProposalByEmail — concorrência real (Promise.all, ...)
  > 13. 2 chamadas INITIAL concorrentes na MESMA Proposal DRAFT:
       exatamente 1 SMTP, exatamente 1 proposal.sent, ZERO proposal.email_resent

AssertionError: expected "spy" to be called 1 times, but got 2 times
  Back_end/src/lib/propostas/repository.send-email.integration.test.ts:675
```

As asserções anteriores (`r1.sent`, `r2.sent`) passaram: as **duas** chamadas
enviaram e-mail de verdade.

## O que foi verificado

| Verificação | Resultado |
| --- | --- |
| O merge com a `main` tocou `propostas/` ou `email/`? | **Não** (`git diff --stat b2f34b4 3dc7a2a` vazio nesses caminhos) |
| O teste sozinho (`-t "13. 2 chamadas INITIAL"`) | **Passa** (3,4s) |
| O arquivo inteiro (30 testes, ordem real do gate) | **Passa** (30/30, 15,3s) |
| `vi.resetModules()` no `afterEach`? | Sim — cada teste recebe spy novo; não é acúmulo de chamadas |
| O marcador `proposal.email_sent` é gravado com `tx`? | Sim, e **sem** engolir erro — não é o caso dos `PrismaClientValidationError` engolidos que aparecem no log |

Ou seja: **não é regressão desta branch** e não é contaminação de mock.
Só reproduz sob a carga da execução completa.

## Hipótese, e por que ela não é ainda uma conclusão

`sendProposalByEmail` decide "1º envio vs. reenvio" em dois momentos:

1. **Fora** do lock, `preLockRow` define `intendedResend` (a proposta já estava
   `SENT`/`VIEWED` quando o chamador olhou?).
2. **Sob** o lock, se `intendedResend` for verdadeiro, o modo é `resend` —
   e `resend` **sempre** manda e-mail, sem consultar o marcador.

Se a leitura pré-lock da 2ª chamada acontecer **depois** do commit da 1ª, ela
lê `SENT`, conclui "reenvio explícito" e manda o 2º e-mail. O caminho existe no
código; o que não está provado é que foi ele que ocorreu — nenhuma evidência da
execução distingue esse caminho de `first_send_late`.

O cenário equivalente em produção é real: dois cliques quase simultâneos em
"Enviar" (ou painel + link público) em que a segunda requisição lê o estado já
gravado pela primeira. O resultado seria **dois e-mails para o cliente** —
incômodo, não perda de dados: a transição `DRAFT → SENT`, o evento
`proposal.sent` e os follow-ups continuam únicos (protegidos pelo advisory lock
e pelo `claimProposalSent`).

## Por que não foi "corrigido" agora

A correção honesta é a intenção vir **do chamador** (a rota sabe se o usuário
clicou "Enviar" ou "Reenviar"), em vez de ser inferida de uma leitura que
corre com outra requisição. Isso muda a assinatura pública de
`sendProposalByEmail` e os callers — mudança de escopo próprio, fora da rodada
de aprovação configurável de chamados, e que merece o seu aval.

Aumentar timeout, reordenar teste ou afrouxar a asserção não foram feitos: o
teste está certo sobre o que o sistema deveria garantir.

## Próximo passo sugerido

Passar a intenção explicitamente:

```ts
sendProposalByEmail(id, { intent: "first_send" | "resend", ... })
```

e manter o marcador transacional como desempate apenas quando a intenção não
vier informada (compatibilidade com os callers atuais).

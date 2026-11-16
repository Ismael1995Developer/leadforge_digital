# Bug-029 — CI da `main` vermelho depois da Feature-033 (teste com data vencida e cookie sem AUTH_SECRET)

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código                                                   |
| Gravidade   | S3 (CI da `main` vermelho; produção não afetada)                      |
| Tipo        | Defeito antigo (teste dependente da data) + Ambiente (CI sem `AUTH_SECRET`) |
| Área        | Back_end (teste) / Front_End (teste)                                  |
| Branch      | `fix/bug-029-ci-main-testes-data-e-auth-secret`                       |
| Aberto em   | 2026-11-16                                                            |
| Relacionado | Feature-033 (PRs #568–#571), run 43795198983                          |

## 1. Relato

Depois do merge dos PRs da Feature-033, o CI da `main` falhou na fase de integração com 2 testes
(324 passaram).

## 2. Reprodução

```
node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/ciclo-vida/recorrencia.integration.test.ts --maxWorkers=1
AUTH_SECRET= node scripts/run-with-test-env.mjs npx vitest run Front_End/src/app/api/auth/cadastro/route.integration.test.ts --maxWorkers=1
```

## 3. Evidências

| Verificação | Resultado |
| --- | --- |
| `recorrencia` no commit `309ba159` (antes da Feature-033), hoje | **Falha** igual → não é regressão |
| `recorrencia` no CI de 2026-11-14 (mesmo código) | Passou → depende da data |
| `cadastro` com `AUTH_SECRET` vazio, sem a correção | Falha: `expected '' to contain 'lf_pending_verify='` |
| Os dois, com a correção e `AUTH_SECRET` vazio | Passam |

## 4. Causa raiz

1. **`recorrencia.integration.test.ts` › "replay de pagamento não duplica a série":** o teste usa
   datas fixas de outubro/2026 (âncora 23/10), mas `afterInvoiceSettled`
   (`Back_end/src/lib/cobranca/repository.ts:479`) chama `recomputeCustomerLifecycleForClient` sem
   `now`, isto é, com o relógio real. A partir de 2026-11-16 a cobrança seguinte (vencimento 23/11)
   entra na janela de geração e nasce uma 2ª fatura legítima; o teste contava 2 e acusava
   "duplicação". O código de produção está certo (depois de um pagamento, "agora" é o relógio real).
2. **`cadastro/route.integration.test.ts` (Feature-033.C1):** o cookie `lf_pending_verify` é
   assinado com `AUTH_SECRET`; sem a variável (CI) ele não é emitido, por desenho. Localmente o
   `AUTH_SECRET` existia e o teste passava.

## 5. Correção

- `recorrencia`: só nesse teste, o relógio (`Date`) fica no instante do pagamento
  (`vi.useFakeTimers({ toFake: ["Date"] })` + `vi.setSystemTime(PAID_AT)`), restaurado no `finally`.
- `cadastro`: o teste fixa um `AUTH_SECRET` fictício e restaura o anterior no `afterEach`.

Nenhuma mudança em código de produção.

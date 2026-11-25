# Bug-042 — Isenção com prazo não vence: o cliente continua operando depois da data final

| Campo       | Valor                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Status      | Corrigido no código (sem commit); `make check-rapido` verde                   |
| Gravidade   | S2                                                                            |
| Tipo        | Defeito antigo                                                                |
| Área        | Back_end                                                                      |
| Branch      | `fix/bug-042-isencao-com-prazo-nao-vence`                                     |
| Aberto em   | 2026-11-25                                                                    |
| Relacionado | Feature-048 (048.7/048.8, isenção), Feature-018.3 (concessões), Feature-060   |

## 1. Relato

Esperado: uma isenção temporária deixa de valer na data final. O cliente volta
ao estado sem isenção (pacote `free`, ou `awaiting_payment` no LegisPro que
nasceu sem trial e nunca pagou) e nenhuma cobrança retroativa é criada.

Observado na auditoria de 2026-11-25 (leitura de código, sem produção): depois
da data final, a tela da organização já mostra "não isento", mas o cálculo do
direito continua devolvendo os módulos do plano da isenção. Acesso indevido
sem cobrança.

## 2. Reprodução

Ainda não executada (a auditoria era só leitura). Teste a escrever primeiro:

1. Conceder isenção com `periodEndsAt` no futuro a uma organização sem
   assinatura (`setExemption`).
2. Avançar o relógio (`now`) para depois de `periodEndsAt`.
3. Resolver o direito efetivo (`resolveEffectiveRights`) e `loadProductAccess`.

Resultado esperado hoje (a confirmar no teste): direito `operate` com os
módulos do plano concedido; `getExemptionView` diz "não isento".

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `paidInForce` (`saas-catalog/resolve.ts:67-82`) | `standing === "active"` devolve `operate` sem olhar `periodEndsAt` |
| Consulta dos pacotes (`saas-catalog/repository.ts:614`) | `findMany` sem filtro por `periodEndsAt` |
| Quem encerra o pacote | Só `exemption.ts:231` (desativação manual); busca por `saasPackageAssignment.update` em `Back_end/src` não acha job |
| Leitura da vista (`exemption.ts:114-116`, `repository.ts:1127-1140`, `access.ts:94-100`) | Comparam `periodEndsAt > now`: a tela e o acesso do produto respeitam o prazo, o direito não |
| Teste atual (`self-service.integration.test.ts:3676-3697`) | Troca a isenção antes do prazo; não cobre o vencimento |

## 4. Causa raiz

A expiração da isenção é só "preguiçosa" e inconsistente: três leitores
comparam a data, e o quarto, o que decide o direito (`paidInForce`), não.
Nenhum job muda o `standing` do pacote vencido para `ended`.

## 5. Correção (proposta, menor possível)

1. `paidInForce` (ou o ponto onde o pacote simulado vira `PackageSubscription`
   no `repository.ts`): pacote simulado `active` com `periodEndsAt <= now` não
   opera (`off`).
2. Encerramento persistido no job `saas-assinaturas` já existente (sem job
   novo): para cada pacote simulado vencido, `standing = ended`, um
   `SaasGrantEvent` (ator "sistema", motivo "prazo da isenção encerrado") e o
   sync da ponte LegisPro. Idempotente: pacote já `ended` não é tocado.
3. Verificar se o checkout bloqueia antes de o isento contratar
   (`SCOPE_MISMATCH` em `repository.ts:656-660`); se não bloquear, registrar
   como achado separado.

Testes que reproduzem (escritos antes da correção): isenção vencida não opera;
o job encerra uma vez só e uma segunda rodada não grava nada; isenção
permanente (sem `periodEndsAt`) nunca é tocada.

## 6. Alcance

- Qualquer isenção com prazo concedida desde a Feature-018.3/048.7.
- Dados afetados: pacotes simulados `active` com `periodEndsAt` no passado.
  Consulta de inventário (read-only) antes do job rodar pela primeira vez, para
  o dono saber quantos clientes mudam de estado.
- Efeito colateral a decidir com o dono: o primeiro encerramento em massa
  muda o acesso desses clientes de uma vez.

## 7. Andamento

| Data       | O que aconteceu                                  | PR |
| ---------- | ------------------------------------------------ | -- |
| 2026-11-25 | Achado na auditoria da Etapa 1 (Feature-060) e confirmado no código | —  |
| 2026-11-25 | Correção: `repository.ts` trata pacote simulado vencido como `ended` pelo relógio; `expireExemptions` (`exemption.ts`) grava o encerramento no cron `saas-assinaturas`. 2 testes novos em `self-service.integration.test.ts` (o de vencimento falha sem a correção com `expected 'plus' not to be 'plus'`). `make check-rapido` verde (1302 testes) | —  |

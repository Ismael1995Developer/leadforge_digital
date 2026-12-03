# Ponte LegisPro — controle de planos e cotas (A5.6)

A LeadForge é a fonte oficial de planos, módulos, extras, promoção, isenção e limites. O LegisPro só
aplica o que a ponte envia. Números e nomes abaixo são exemplos fictícios; nenhum preço é definido aqui.

## `syncedAt` é a revisão do estado comercial

O relógio é lido dentro da trava e o estado é lido na mesma transação (uma conexão só).

Antes, `syncedAt` era o relógio de quando o job começou. Dois jobs concorrentes liam o estado em instantes
diferentes do que o relógio dizia, e o que leu o estado mais novo podia receber o carimbo mais velho e ser
descartado pelo LegisPro.

Agora (`saas-legispro-bridge/revision.ts`, tabela `SaasLegisproSyncRevision`):

- o estado efetivo (módulos, limites, modo comercial, acesso) e a numeração da revisão acontecem **juntos**,
  sob uma trava por organização (`pg_advisory_xact_lock`): a ordem das revisões é a ordem das leituras;
- a revisão só **avança quando o estado muda** (hash SHA-256 canônico; a tabela guarda só o hash, nunca o
  estado). Reenviar o mesmo estado reaproveita a revisão: reenvio não é novidade;
- a revisão é estritamente crescente por organização (`max(agora, anterior + 1 ms)`);
- o LegisPro aceita carimbo igual (idempotência) e descarta o mais antigo (`ignored: "STALE"`).

## Modo comercial (`commercialMode`)

`read_only` quando há direito sobre módulos mas **nenhum** pode gravar (carência vencida, assinatura
encerrada, promoção vencida em versão sem piso gratuito). Um módulo operável com escrita basta para `normal`.
Sem nenhum módulo calculado, `normal`: quem decide é o bloqueio de acesso (`access`). O LegisPro aplica o
modo no servidor (ver `docs/legispro/LIMITES-PLANOS-COTAS.md` no LegisPro). LegisPro antigo ignora o campo.

## Promoção só com direito explícito

A promoção (teste de 90 dias) só vira limite quando: existe a **concessão** (`SaasPromotionGrant`) da
organização, para a **versão** comercial em vigor; a **janela** está vigente; **não há** pacote pago em vigor;
e a organização não perdeu a promoção por já ter pago. Plano Essencial (Basic) ativo, mesmo com a janela
ainda aberta, fica no teto do Essencial. Segunda trava na saída da ponte (`legisproLimitsFromRights`):
módulo cuja única origem é a promoção não gera cota se a promoção não vale ou se há plano pago.

## Isenções e extras

- A isenção é um pacote concedido pelo Master **com os limites do pacote**; nunca ilimitada.
- Isenção em vigor bloqueia cobrança (`EXEMPT`): **nova contratação ou mudança de plano exige encerrar a
  isenção e uma nova condição comercial**; a isenção anterior não é herdada.
- Isenção **não leva extras**: só extra contratado e pago, ou concessão específica do Master, soma cota.

## Descrição e unidade na origem

O texto do extra (`+5 GB de armazenamento`, `+1 Usuário`) usa a **unidade do catálogo** (`addonAmountText`).
Na edição da oferta, nome que fala de um recurso e métrica que soma outro (nome "Processos adicionais"
somando Usuários) é recusado (`PRICING_INVALID`). Preços, quantidades e periodicidades não mudam.

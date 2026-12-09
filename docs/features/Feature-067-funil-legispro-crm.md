# Feature-067 — Funil comercial do LegisPro no CRM

| Campo        | Valor                                                        |
| ------------ | ------------------------------------------------------------ |
| Status       | 067.1 no código                                              |
| Área         | Back_end (`saas-crm`, `saas-recovery`, `saas-catalog`)       |
| Branch       | `feat/feature-066-landing-legispro-conversao`                |
| Criado em    | 2026-12-02                                                   |
| Responsável  | dono (pedido) / execução da etapa 1 nesta sessão             |
| Relacionados | Feature-018.2, 048, 052, 057; pendência B3                   |

## 1. Objetivo

Quem se identifica no LegisPro aparece no CRM da agência no momento certo
(teste, checkout, assinatura ou recuperação), sem um segundo funil e sem
mensagem real.

## 2. Escopo

- **Entra na 067.1:** projeção pura do momento, dos dias de teste e da
  atribuição comercial. Reusa a etapa do "SaaS Gestão" e os motivos da
  recuperação.
- **Fica de fora:** pipeline novo, coluna nova, e-mail, WhatsApp, tarefa
  nova e mudança de schema. Dependem de autorização (B3) ou de uma etapa
  seguinte.

## 3. Fluxo atual

O cartão nasce em `syncOrganizationDeal` depois que a organização existe.
A etapa sai de `deriveSaasCrmStage`. Aviso de teste, inatividade e
onboarding sai de `detectReasons`, só se houver regra, e o canal padrão é
a central interna. E-mail de recuperação está na pendência B3, fechada.

O pipeline "Aquisição Digital" é o ciclo antigo da agência. Não é o
LegisPro. O onboarding do escritório já é o cartão "Primeiros passos" e o
aviso de monitoramento, decididos pela LeadForge.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Pipeline | `SaaS Gestão` | Usar. Não criar "LegisPro \| Aquisição SaaS" |
| Etapa | `deriveSaasCrmStage` | Usar. Pagamento pendente continua Free ativo, como o teste trava |
| Teste | `effectiveTrialDays` | Usar. 1 a 90, teto da versão |
| Aviso | `saas-recovery` | Usar. Sem regra, nada sai |
| Onboarding | Feature-052 | Usar. Dias restantes não entram nesta etapa |
| E-mail | fila SMTP existente | Não chamar |

## 5. Arquitetura escolhida

`legispro-funnel.ts` fica ao lado de `stage.ts`. Não há tabela, rota nem
dependência. Evento do navegador devolve estágio `null`.

## 6. Regras de negócio

- Dias de teste vêm da política e da versão, nunca de um 7 fixo.
- Assinatura só com status gravado no servidor.
- Descadastro zera a recuperação.
- Assinatura ativa cancela o aviso de teste.
- Atribuição aceita UTM, plano, status do teste, último acesso e contagens.
  Processo, CNJ, cliente, parte, OAB e documento são descartados.

## 7. Dados e migrations

Não se aplica na 067.1.

## 8. Segurança

Sem rota nova. Sem segredo. O CRM da agência continua no tenant e no espaço
já usados por `syncOrganizationDeal`. Nada processual entra na projeção.

## 8.1 UX/UI e performance

Não se aplica nesta etapa.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco | Aceite |
| ----- | -------- | ----- | ------ |
| 067.1 | Projeção e testes | Parecer um funil novo | Teste recusa o navegador e o dado processual |
| 067.2 | Dias restantes no cartão de onboarding | Mostrar número que não é o da concessão | Só depois de ler a concessão no servidor |
| 067.3 | E-mail de recuperação | Enviar sem autorização | Só com a pendência B3 aprovada |

## 10. Validação

Vitest de `legispro-funnel.test.ts`. Sem banco, sem SMTP, sem pagamento real.

## 11. Riscos e pontos em aberto

- A oferta pública lida antes traz 90 dias. A linha de política no banco de
  produção não foi lida.
- Criar as etapas pedidas como colunas novas moveria cartões que hoje estão
  em Free ativo, Plus, Premium, Em risco e Cancelada.
- B3 continua fechada: nenhum texto de automação foi gravado.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-02 | 067.1 | Projeção pura e testes | — | Sem commit, push ou deploy |

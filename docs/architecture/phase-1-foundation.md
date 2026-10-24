# Fase 1 — Fundação comercial e atendimento confiável

## Decisões

1. A migração é aditiva. `WaContact`, `WaChat`, `WaMessage` e a inbox atual
   continuam existindo e permanecem como fonte de leitura durante a Fase 1.
2. `ChannelAccount`, `Contact`, `Conversation` e `Message` recebem backfill e
   dual-write. A troca definitiva de leitura só deve ocorrer depois da
   conferência de contagens e amostras por tenant/conta.
3. Toda chamada de canal passa progressivamente por `ChannelProvider`. O
   adaptador `WHATSAPP_GATEWAY` preserva Baileys/QR; o
   `WHATSAPP_CLOUD_API` usa configuração explícita e não é ativado pelo deploy.
4. IA não participa de inbox, SLA, distribuição, dashboard ou follow-up.
   `AI_FEATURES_ENABLED=false` é o kill switch global; cada tenant também
   precisa de `Tenant.aiEnabled=true`. Resposta automática exige ainda
   `AI_AUTO_REPLY_ENABLED=true` e `Tenant.aiAutoReplyEnabled=true`.
5. Enviar uma proposta cria tarefas D+1, D+3, D+7 e D+15 dentro de uma
   transação. `ProposalFollowUp(proposalId, sequence)` impede duplicação.
6. Aceite, recusa, cancelamento, expiração e negócio ganho/perdido cancelam
   apenas lembretes ainda pendentes. Registros e eventos não são apagados.

## Limites deste incremento

- A inbox continua lendo os modelos `Wa*`; os modelos genéricos estão em
  backfill/dual-write para permitir a troca sem perda de dados.
- O adaptador Cloud API está preparado para envio de texto, porém não é ativado
  automaticamente e ainda não substitui todos os recursos do gateway por QR.
- Tenant real já governa autenticação, canais, inbox, CRM, tarefas e follow-up
  nos caminhos alterados. Repositórios legados fora desta fase ainda usam o
  fallback de compatibilidade e precisam ser migrados antes de provisionar uma
  segunda empresa em produção.
- A permissão atual por papel, espaço e conta de WhatsApp foi preservada. RBAC
  granular por tenant/departamento/canal será um incremento próprio antes da
  disponibilização comercial multiempresa.

## Migration e backfill

Arquivo:
`Back_end/database/migrations/20260729210000_phase1_channel_foundation/migration.sql`.
O complemento `20260729220000_repair_existing_schema_drift` alinha, de forma
aditiva, campos e estados antigos que já constavam no Prisma, mas não existiam
fisicamente em todos os bancos.

Como o banco histórico não possuía `_prisma_migrations`, o diretório também
contém `20260729200000_existing_schema_baseline`. Em bancos existentes, marque
somente essa baseline completa como aplicada antes de `migrate deploy`; ela foi
gerada a partir do schema anterior à Fase 1 e é executada normalmente apenas na
criação de um banco novo:

```powershell
npm.cmd exec prisma -- migrate resolve --applied 20260729200000_existing_schema_baseline
npm.cmd exec prisma -- migrate deploy
```

A migration:

- cria tenant/membership sem remover o tenant legado;
- cria modelos genéricos de canal e referências `legacyWa*`;
- copia contas, contatos, conversas e mensagens atuais;
- calcula os primeiros relógios históricos de SLA com base em `WaMessage`;
- adiciona configurações de SLA e contagem de reabertura;
- cria follow-ups e vínculo auditável com tarefas;
- adiciona `dealId` à trilha comercial.

Antes do deploy:

1. fazer backup do PostgreSQL;
2. executar `prisma migrate deploy` em homologação;
3. comparar contagens entre `Wa*` e os modelos genéricos por tenant/espaço;
4. validar envio manual pelo gateway legado;
5. validar uma proposta de teste e os quatro lembretes;
6. manter Cloud API e IA desativadas.

## Variáveis

- `DEFAULT_TENANT_ID`: compatibilidade durante o rollout do tenant legado.
- `AI_FEATURES_ENABLED`: opt-in global para qualquer chamada de IA.
- `AI_AUTO_REPLY_ENABLED`: opt-in global separado para ação autônoma.
- `WHATSAPP_CLOUD_API_VERSION`: versão explicitamente aprovada da Graph API.
- `WHATSAPP_CLOUD_ACCESS_TOKEN`: token em secret store; nunca no banco.
- `WHATSAPP_CLOUD_GRAPH_URL`: base da Graph API.

## Rollback

O rollback funcional é imediato e não destrutivo:

1. desativar contas `WHATSAPP_CLOUD_API` e manter
   `WHATSAPP_GATEWAY` ativa;
2. manter as rotas de leitura em `Wa*` (comportamento desta fase);
3. definir `AI_FEATURES_ENABLED=false` e
   `AI_AUTO_REPLY_ENABLED=false`;
4. interromper o dual-write removendo a chamada
   `ingestGenericChannelBatch`, se necessário;
5. cancelar follow-ups pendentes pela aplicação, preservando tarefas/eventos.

Não remover tabelas/colunas da migration durante um incidente. A remoção física
só pode ocorrer em uma migration posterior, depois do período de retenção,
backup e conferência de que nenhum consumidor ainda lê os dados novos.

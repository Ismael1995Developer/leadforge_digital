# Feature-027 — IA nos SaaS: modelos da plataforma e saldo por tokens

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | Anotada (2026-11-12) — **não planejada em detalhe nem aprovada**        |
| Área         | Back_end / Front_End (master) / saas/legispro                          |
| Branch       | a definir                                                              |
| Criado em    | 2026-11-12                                                             |
| Responsável  | proprietário                                                           |
| Relacionados | Feature-025 (decisão de não portar chaves de API por escritório)        |

## 1. Direção definida pelo dono (2026-11-12)

- **Sem chaves de API de agentes criadas pelo cliente.** O sistema da Karine tinha
  `UserApiKey` por escritório (`Bearer lpk_…`); isso **não** será portado.
- O **master (LeadForge Digital)** guarda as chaves dos provedores de IA nas
  configurações da plataforma. O cliente final só **escolhe um modelo** que a
  plataforma já oferece e usa.
- Uso medido em **tokens** e **descontado de um saldo** pré-pago do escritório
  (sem saldo, sem uso).
- Haverá um catálogo de modelos habilitados pelo master (por plano/módulo).

## 2. Pauta de segurança e LGPD (a tratar antes de implementar)

Anotado a pedido do dono para uma conversa própria. Ponto central: a IA precisa
ser **útil** (acrescentar dados em cadastros e ajudar em tarefas) **sem** abrir
dado de cliente dos escritórios de forma indevida.

1. **Escopo de dados:** o que cada modelo/assistente pode ler e escrever, sempre
   dentro do escritório (`tenantId`) e das permissões do usuário que chamou.
2. **Escrita assistida:** a IA propõe, o humano confirma (rascunho → aprovação),
   com trilha de auditoria de tudo que ela criar/alterar.
3. **LGPD:** base legal, minimização do que vai ao provedor, contrato/DPA com os
   provedores, retenção e logs (não guardar prompt com dado pessoal além do
   necessário), direito de exclusão, aviso ao titular do dado.
4. **Isolamento:** nunca misturar contexto entre escritórios; sem treino com dado
   do cliente.
5. **Abuso e custo:** limite por escritório, rate limit, teto de gasto, bloqueio
   por saldo.
6. **Segredos:** chaves dos provedores só no master (cifradas), nunca no cliente.
7. **Contratos e uso sensível:** dados de processos sigilosos (segredo de
   justiça) devem poder ser excluídos do alcance da IA.

## 3. Peças prováveis (a desenhar)

Configuração de provedores e modelos no painel master; carteira/saldo por
escritório e lançamento por consumo; gateway interno de IA (único ponto que fala
com os provedores, mede tokens e aplica as regras acima); catálogo de modelos por
plano; telas do cliente (escolher modelo, ver saldo e consumo).

## 4. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 027.0 | Direção e pauta de segurança registradas | — | Falta plano técnico e aprovação |

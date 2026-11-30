# Feature-064 — Manutenção programada

| Campo        | Valor                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Status       | Implementada (gate local aprovado; não publicada)                                                       |
| Área         | Back_end / Front_End / database + legispro                                                              |
| Branch       | `feat/feature-064-manutencao-programada` (LeadForge e LegisPro)                                         |
| Criado em    | 2026-11-30                                                                                              |
| Responsável  | dono do produto / Claude                                                                                |
| Relacionados | Feature-019.6 (anúncios), Bug-033 (anúncios no LegisPro), Bug-036 (janela), Feature-053.2 (comunicados) |

## 1. Objetivo

A equipe avisa os clientes de uma manutenção programada a partir da Gestão SaaS, sem `.env`, reinício ou deploy. No LegisPro, cada usuário vê o aviso uma vez, num pop-up discreto que não bloqueia o trabalho. A ciência fica gravada no servidor e vale em todos os dispositivos. A Gestão SaaS mostra quantos viram e quantos confirmaram. O aviso é só informativo: não coloca o SaaS em manutenção nem bloqueia acesso.

## 2. Escopo

- **Entra:**
  - configuração "Manutenção programada" na Gestão SaaS (Comunicação);
  - entrega pela ponte de comunicação que já existe (Bug-033);
  - pop-up no LegisPro e histórico na central "Novidades";
  - ciência por usuário no LegisPro;
  - números de alcance e confirmação lidos do LegisPro.
- **Fica de fora:**
  - modo de manutenção real (bloqueio de acesso);
  - e-mail, WhatsApp ou notificação externa;
  - exibição no LeadForge Flow. O modelo aceita o produto `leadforge_flow`, mas hoje o único sistema compatível é o LegisPro (ver §11);
  - faixa permanente.

## 3. Fluxo atual

**Anúncios (Feature-019.6 e Bug-033).** Cada etapa, na ordem:

1. **Gestão:** `Back_end/src/saas-announcements/saas-announcements.controller.ts` (`requireMasterAdmin`) chama `lib/saas-announcements/repository.ts` (`create`/`update`/`delete`, trilha `saas.announcement_changed`).
2. **Ponte:** `GET /api/platform/legispro/comunicacao` (`Front_End/src/app/api/platform/legispro/comunicacao/route.ts`, `x-platform-secret`) chama `listBridgeCommunications`. O resultado traz `announcements` (só PROMO, por `rankAnnouncements`) e `news` (NEWS), na janela `startsAt` ≤ agora < `endsAt` (`schedule.ts`) e por pacote e produto.
3. **LegisPro:** `src/lib/comunicacao/leadforge.ts` busca, valida com Zod e guarda 5 min por escritório. Em falha, devolve o último dado bom ou listas vazias.
4. **LegisPro:** `src/app/api/painel/comunicacao/route.ts` usa `requireTenant` e aplica `AnnouncementReceipt` (único por usuário e anúncio). O POST grava `dismissed`/`read`, só para os ids publicados ao escritório.
5. **Tela do LegisPro:** `ComunicacaoProvider` (uma busca por carregamento do painel), `PanelAnnouncements.tsx` (`AnnouncementStrip` e `AnnouncementOverlays`, popup `MODAL` com fundo escuro, só no dashboard) e `NovidadesBell`.

**Comunicados (Feature-053.2):** `SaasBroadcast` gera `SaasClientNotification` por organização. No LegisPro esse sino é **só do administrador** e só traz Financeiro e Sistema (decisão do dono, 2026-11-24, `saas-client-notifications/types.ts`).

## 4. O que já existe e será reutilizado

| Necessidade                        | Existente encontrado                                                     | Decisão                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Conteúdo, status, janela, produto  | `SaasAnnouncement` (status ACTIVE/PAUSED, `endsAt`, `products`)          | **Estender:** novo `kind = MAINTENANCE` e 4 colunas                                                       |
| Ativar e desativar sem duplicar    | status ACTIVE ↔ PAUSED no mesmo id                                       | **Usar.** Reativar mantém o id, e as ciências continuam valendo                                          |
| Expiração automática               | `endsAt` + `scheduleState` (Bug-036)                                     | **Usar**                                                                                                   |
| Trilha de publicação e desativação | `logCommercialEvent("saas.announcement_changed")`                        | **Estender** com as ações `activated` e `deactivated`                                                      |
| Distribuição ao LegisPro           | ponte `/api/platform/legispro/comunicacao` + cache de 5 min              | **Estender:** novo campo `maintenance` no DTO (o LegisPro antigo ignora chave desconhecida)              |
| Ciência por usuário                | `AnnouncementReceipt` (LegisPro), `kind` texto livre                     | **Usar** com dois valores novos, `seen` e `acknowledged`, **sem migration no LegisPro**                  |
| Pop-up                             | `AnnouncementModal` (bloqueia a tela, só no dashboard)                   | **Não serve como está:** a regra pede aviso discreto, sem bloquear. Novo `MaintenanceNotice` ao lado, com os mesmos botões |
| Histórico                          | `NovidadesBell` (central "Novidades")                                     | **Estender** com a seção "Manutenções"                                                                   |
| Leitura LeadForge → LegisPro       | `saas-legispro-bridge/client.ts` (`fetchLegisproFacts`, padrão nunca lança) | **Estender** com `fetchLegisproAnnouncementReceipts`                                                       |
| Rota de máquina no LegisPro        | `isValidPlatformSecret` (`/api/platform/capacity`)                       | **Usar**                                                                                                   |
| Datas do formulário                | `Front_End/src/components/panel/saas/dates.ts` (usa o fuso do navegador) | **Estender** com a conversão explícita `America/Sao_Paulo`                                                |
| Comunicados `SaasBroadcast` (tem `MAINTENANCE`) | Feature-053.2                                               | **Não serve:** no LegisPro só chega ao administrador, sem pop-up. Cancelar é definitivo (não reativa) |

## 5. Arquitetura escolhida

- **LeadForge, banco:** `SaasAnnouncementKind` ganha `MAINTENANCE`. `SaasAnnouncement` ganha:
  - `maintenanceStartsAt` e `maintenanceEndsAt`;
  - `showPopup` (padrão `true`);
  - `publishedAt`: a primeira ativação. Nunca é sobrescrito.

  Todos são nullable ou têm padrão.
- **LeadForge, regra** (`Back_end/src/lib/saas-announcements`):
  - `selectMaintenance` (puro, em `select.ts`);
  - schema `maintenance*` em `validation.ts`;
  - funções `listMaintenance`, `createMaintenance`, `updateMaintenance` e `setMaintenanceActive` em `repository.ts`.

  `MAINTENANCE` fica fora da lista de anúncios, das métricas PROMO e do `/flow`. Esses filtros já passam por `kind`, e a lista ganha o filtro.
- **LeadForge, borda:** rotas `api/painel/saas/anuncios/manutencao` no controller que já existe (`requireMasterAdmin`).
- **LeadForge, tela:** aba "Manutenção programada" em Gestão SaaS → Comunicação, com `PanelPage`, `Card`, `Badge`, `Button` e `Modal`.
- **LegisPro:**
  - `leadforge.ts` valida `maintenance`;
  - `service.ts` escolhe o pop-up e o histórico;
  - a rota do painel ganha as ações `maintenance_seen` e `maintenance_ack`;
  - rota de máquina nova `GET /api/platform/comunicacao/recibos?ids=`, que devolve só contagens;
  - componente `MaintenanceNotice`.
- **Alternativas descartadas:**
  - estender `SaasBroadcast`: no LegisPro só chega ao administrador e não reativa;
  - tabela nova de manutenção: duplicaria status, janela, produto, trilha e ponte;
  - empurrar as ciências do LegisPro para a LeadForge: exigiria fila e reenvio. A leitura sob demanda já se recupera sozinha.

## 6. Regras de negócio

1. Ativar (`true`) põe o aviso em ACTIVE e grava `publishedAt` se ainda estiver vazio. Desativar (`false`) põe em PAUSED. O id nunca muda, e as ciências são preservadas.
2. "Nova manutenção" cria outro registro, com outro id.
3. O aviso é entregue enquanto estiver ACTIVE, dentro de `startsAt` ≤ agora < `endsAt` (`endsAt` é a expiração, obrigatória) e com o produto no público. Público vazio significa todos os sistemas compatíveis.
4. LegisPro:
   - o pop-up aparece **uma vez** para quem ainda não o viu, em qualquer tela, sem fundo escuro e sem tirar o foco;
   - exibir grava `seen` (alcance). Depois disso o aviso não volta sozinho, nem ao atualizar a página, trocar de tela ou entrar de novo (decisão do dono, 2026-11-30);
   - "Entendi", o ícone X e Esc gravam `acknowledged` (ciência). Quem viu e não confirmou conta como pendente e ainda encontra o aviso no histórico;
   - ciência é por usuário, vale em qualquer escritório e dispositivo e não se repete em novo login;
   - o aviso fica na seção "Manutenções programadas" da central "Novidades". A ponte manda os vigentes (`live: true`) e, por 30 dias depois de desativar ou expirar, os já publicados (`live: false`, rótulo "Aviso encerrado"). Só `live: true` abre pop-up.
5. Com `showPopup = false`, o aviso vai só para o histórico.
6. Números na Gestão SaaS (somados entre escritórios):
   - **alcançados** = usuários com `seen` ou `acknowledged`;
   - **confirmados** = `acknowledged`;
   - **pendentes** = alcançados − confirmados.
7. Nada sai por e-mail ou WhatsApp. O acesso ao SaaS nunca é bloqueado.
8. Datas digitadas e exibidas em `America/Sao_Paulo` e gravadas em UTC.
9. Prazo de propagação: até 5 min (o cache da ponte no LegisPro), tanto para aparecer quanto para parar.

## 7. Dados e migrations

- **LeadForge:** uma migration aditiva com `ALTER TYPE ... ADD VALUE 'MAINTENANCE'` e 4 colunas nullable ou com padrão. Registros atuais não mudam.
- **LegisPro:** sem migration. `AnnouncementReceipt.kind` já é texto, e o par `seen` → `acknowledged` é uma atualização da mesma linha, que nunca volta atrás.

## 8. Segurança

- **Guard:** `requireMasterAdmin` na gestão; `x-platform-secret` nas duas rotas de máquina; `requireTenant` na ciência.
- **Tenant:**
  - a ciência grava `tenantId` e `userId` da sessão, nunca da requisição;
  - só ids publicados agora para o escritório são aceitos;
  - a rota de recibos devolve só números, sem usuário nem escritório.
- **Zod nas duas pontas:** texto puro com tamanho limitado e sem caracteres de controle; datas ISO com fuso.
- **XSS:** texto sempre renderizado como texto (React). Sem HTML no aviso de manutenção.
- **Idempotência:** ativar duas vezes não muda `publishedAt`; ciência por `upsert` na chave única; a contagem é derivada.
- **Falhas:** a ponte indisponível gera listas vazias ou o último dado bom. O painel e o login não dependem da central. A ciência que falhar é reenviada na próxima carga. O painel da LeadForge mostra "números indisponíveis" sem quebrar.
- **Logs:** só ids e enums, sem o texto do aviso.

## 8.1 UX/UI e performance

- **Gestão SaaS:**
  - formulário com interruptor ativo e inativo, sistema de destino, título, mensagem, início e previsão de fim, pop-up e expiração;
  - lista com status (Ativo, Agendado, Expirado, Desativado), destino, alcançados, confirmados, pendentes, publicação e expiração;
  - estados de carregando, vazio e erro.
- **LegisPro:** cartão fixo no canto superior direito, abaixo do cabeçalho (no celular, faixa na base). É `role="dialog"` não modal e não rouba o foco. Tem o botão "Entendi", o ícone X e o Esc, que só age com o foco no aviso. O canto inferior esquerdo foi descartado na conferência no navegador, porque ficava sob a barra lateral.
- **Performance:** a contagem de recibos é uma consulta `groupBy` com índice na chave única, até 100 ids.

## 9. Etapas de entrega

| Etapa | Objetivo                                                                    | Arquivos prováveis                                                                                      | Risco | Critério de aceite                                                                   |
| ----- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------ |
| 064.1 | Modelo, regra e ponte na LeadForge                                         | `database/schema.prisma`, migration, `saas-announcements/{types,validation,select,repository}.ts`        | Médio | Ativar, desativar, reativar e expirar por teste; anúncios e Flow sem mudança          |
| 064.2 | LegisPro: pop-up, histórico, ciência e rota de recibos                      | `src/lib/comunicacao/*`, `api/painel/comunicacao`, `api/platform/comunicacao/recibos`, `comunicacao/*.tsx` | Médio | Uma vez por usuário, entre dispositivos, por escritório; falha da ponte não quebra   |
| 064.3 | Gestão SaaS: controller, contagens e tela                                   | controller, `saas-legispro-bridge/client.ts`, página e componente                                        | Baixo | Status e números corretos; LegisPro fora do ar mostra "indisponível"                 |
| 064.4 | Gate dos dois repositórios, capturas de tela e PRs                          | —                                                                                                       | —     | `make check` (LeadForge) e gate do LegisPro verdes                                   |

## 10. Validação

- **Unitários:** seleção e janela de manutenção; validação; `applyReceipts` com manutenção; renderização do pop-up.
- **Integração** (`_test`, Postgres do Docker):
  - repositório LeadForge: ativa, desativa, reativa sem duplicar e expira;
  - ciência no LegisPro: dois usuários, dois escritórios, dois dispositivos e upgrade `seen` → `acknowledged`;
  - rota de recibos.
- **Rotas:** permissão (não Master recusado, segredo errado 401), id fora do escritório recusado, ponte fora do ar.
- **Navegador:** capturas da Gestão SaaS e do LegisPro (desktop e celular).

## 11. Riscos e pontos em aberto

- **Flow:** fora deste escopo. Hoje "todos os sistemas compatíveis" significa só o LegisPro.
- **Propagação de até 5 min** por causa do cache da ponte.
- **Alcance** conta quem viu, não quem pertence ao público. Usuário que nunca entrou não aparece como pendente.
- **Publicação:** a migration da LeadForge sai no deploy da `main`; o LegisPro precisa da versão com a seção nova. Antes disso, o LegisPro ignora o campo `maintenance`, sem erro.

- **Ciência entre escritórios:** a ciência de manutenção é lida por usuário em qualquer escritório. Os anúncios antigos (Bug-033) continuam lendo por escritório, e um usuário em dois escritórios pode rever no segundo um anúncio que fechou no primeiro (comportamento anterior, fora deste escopo).
- **Modo suporte do Master:** o LegisPro recusa escrita nesse modo, então a visita de suporte não grava ciência e o pop-up reaparece a cada visita de suporte.
- **Modelo local (Ollama):** `make agent-review` recusou por modelo configurado ausente (só `qwen2.5-coder:7b` instalado). Sem download automático, conforme a política; a revisão ficou com o modelo principal.

## 12. Andamento

| Data       | Etapa | Entregue                                                                                                                           | PR      | Observação                                                                                         |
| ---------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------- |
| 2026-11-30 | plano | este documento                                                                                                                     | —       | aprovado pelo dono: exibido não reaparece; destino só LegisPro; execução até os PRs                |
| 2026-11-30 | 064.1 | enum, 4 colunas, migration, `selectMaintenance`, validação, repositório, trilha `activated`/`deactivated`                         | ver PR  | desvio: histórico de 30 dias (`live: false`) para cumprir "preservar o histórico" ao desativar     |
| 2026-11-30 | 064.2 | LegisPro: validação da ponte, `seen`/`acknowledged`, pop-up não modal, histórico, rota de recibos (repositório `legispro`)        | ver PR  | sem migration no LegisPro                                                                          |
| 2026-11-30 | 064.3 | controller, `fetchLegisproAnnouncementReceipts`, aba "Manutenção programada", horário de Brasília em `dates.ts`                   | ver PR  | —                                                                                                  |
| 2026-11-30 | 064.4 | gate dos dois repositórios; 16 verificações no navegador; capturas em [`Feature-064-evidencias/`](./Feature-064-evidencias/)        | ver PR  | posição do pop-up corrigida depois da captura (ficava sob a barra lateral)                         |

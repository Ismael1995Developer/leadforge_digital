/**
 * As rotinas que o agendador interno dispara — uma por endpoint Nest de
 * `Back_end/src/cron/cron.controller.ts` (`POST /api/cron/:key`). Substitui
 * o n8n como relógio (decisão do proprietário, 2026-10-02).
 *
 * Os horários são os dos workflows do n8n (fuso da operação). A rota Nest
 * continua sendo a única dona da regra: o agendador só a chama, com o mesmo
 * `x-cron-secret`. `jobs.test.ts` garante paridade com os `@Post` do
 * CronController (Fase 11 — reservas Next de cron removidas).
 */

import { assertValidSchedule, type JobSchedule } from "./schedule";

export interface ScheduledJob {
  /** Sufixo do endpoint Nest `POST /api/cron/:key`. */
  key: string;
  schedule: JobSchedule;
}

export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  // A cada poucos minutos — filas e varreduras.
  { key: "email-horario-comercial", schedule: { every: 5 } },
  { key: "tarefas-atividade", schedule: { every: 5 } },
  { key: "notificacoes-email", schedule: { every: 5 } },
  { key: "notificacoes-telegram", schedule: { every: 5 } },
  { key: "wa-flows", schedule: { every: 5 } },
  { key: "postiz-dispatch", schedule: { every: 5 } },
  // Executor das operações em providers (Provider Framework, 5A.7): a rota só
  // age nas plataformas listadas em PROVIDER_OPERATIONS_ENABLED (vazia = nada).
  { key: "provedores-operacoes", schedule: { every: 5 } },
  { key: "prospect-scrape-reaper", schedule: { every: 10 } },
  { key: "tickets-fila-sla", schedule: { every: 30 } },
  // Pix/boleto pago com o webhook perdido (Bug-002, 3.5): reconsulta no MP.
  { key: "pagamentos-reconciliacao", schedule: { every: 30 } },
  { key: "tickets-aprovacao-escalonamento", schedule: { every: 30 } },
  // De hora em hora.
  { key: "comercial-expiracao", schedule: { every: 60 } },
  { key: "comercial-reconciliacao", schedule: { every: 60 } },
  { key: "lembretes-editorial", schedule: { every: 60 } },
  // Fim do teste e atrasos se medem em dias; de hora em hora basta. O
  // pagamento não espera esta rotina: recalcula na hora (afterInvoiceSettled).
  { key: "ciclo-vida", schedule: { every: 60 } },
  // CRM "SaaS Gestão" (Feature-018.2): converge a etapa dos negócios com o
  // estado das organizações SaaS. Só grava no CRM da agência; sem efeito externo.
  { key: "saas-crm-sincronizar", schedule: { every: 60 } },
  // Ponte com o Legispro (Feature-024.9): cria o escritório de quem assinou o
  // erp_juridico e converge os módulos do plano. Inerte sem URL/segredo da ponte.
  { key: "saas-legispro-sincronizar", schedule: { every: 15 } },
  // Chamados do cliente SaaS (Feature-019.8): vira o pedido em Ticket na fila
  // da LeadForge. Só grava ticket e avisa a equipe; nada sai para o cliente.
  { key: "saas-suporte-materializar", schedule: { every: 5 } },
  // Monitoramento SIJ do LegisPro (Feature-063): envia as ações da equipe ao
  // LegisPro (fila com novas tentativas) e avisa prazo de 24 h. Só ponte de
  // máquina e sino da equipe; nada sai para o cliente por e-mail.
  { key: "saas-legispro-monitoramento", schedule: { every: 5 } },
  // Comunicados ao cliente SaaS (Feature-053.2): entrega à central de cada
  // organização elegível; só notificação interna, nada sai por e-mail.
  { key: "saas-comunicados", schedule: { every: 15 } },
  // Lista de espera (Feature-055.3): anonimiza inscritos de listas fechadas há
  // mais de 3 meses. Só apaga dado pessoal; nada sai para ninguém.
  { key: "saas-lista-espera-retencao", schedule: { daily: "03:40" } },
  // Registro contra teste repetido (Feature-076.3): apaga os vencidos
  // (24 meses). Só apaga; nada sai para ninguém.
  { key: "saas-registro-teste-retencao", schedule: { daily: "03:50" } },
  // Login social (Feature-076.4): apaga tickets usados ou vencidos há mais de
  // 24 h. Só apaga; nada sai para ninguém.
  { key: "auth-social-tickets-limpeza", schedule: { daily: "03:55" } },
  // Fidelidade (Feature-056.2): aprova marcos que venceram a carência e expira
  // crédito vencido. Só mexe no crédito do próprio cliente; nada sai por e-mail.
  { key: "saas-fidelidade-processar", schedule: { every: 60 } },
  // Recuperação de clientes (Feature-057.2): mensagens internas pela central do
  // cliente, conforme as regras do Master. Nada sai por e-mail ou mensagem.
  { key: "saas-recuperacao", schedule: { daily: "10:15" } },
  // Clientes SaaS em risco de cancelar (Feature-021.4): só avisa a equipe.
  { key: "saas-risco-alertar", schedule: { daily: "09:30" } },
  // Assinaturas SaaS (Feature-022.6): régua de atraso e cobrança do próximo
  // período; inerte com a cobrança desligada e em produção.
  { key: "saas-assinaturas", schedule: { every: 60 } },
  // Conciliação com o provedor (Feature-022.6): eventos pendentes, estorno,
  // chargeback e webhook perdido. Bug-030: a cada 10 min, para o Pix pago com
  // a tela fechada (e sem webhook) ativar a assinatura rápido.
  { key: "saas-conciliacao", schedule: { every: 10 } },
  // Indicações e afiliados (Feature-021.6): converte quem já pagou a 1ª cobrança.
  { key: "saas-indicacao-processar", schedule: { every: 60 } },
  // Diárias.
  { key: "retencao", schedule: { daily: "02:00" } },
  { key: "financeiro-recorrentes", schedule: { daily: "03:00" } },
  { key: "contratos-renovacao", schedule: { daily: "05:00" } },
  { key: "cobrancas", schedule: { daily: "08:00" } },
  { key: "crm-inatividade", schedule: { daily: "09:00" } },
  // Checkout self-service parado em "Checkout iniciado" (4E.8): só registra.
  { key: "checkout-abandono", schedule: { daily: "10:00" } },
  // Mensais (dia 1) — as quatro fecham o mês anterior.
  {
    key: "distribuicao-socios",
    schedule: { monthly: { day: 1, at: "04:00" } },
  },
  { key: "precos-recalculo", schedule: { monthly: { day: 1, at: "05:00" } } },
  { key: "fechamento-horas", schedule: { monthly: { day: 1, at: "06:00" } } },
  // Metas (GOALS.7): congela GoalMonth do mês anterior (snapshot).
  { key: "metas-fechamento", schedule: { monthly: { day: 1, at: "05:00" } } },
  // Apuração do custo Bolten (4D.2): depois do fechamento de horas, antes do
  // expediente; a competência anterior só fecha com o mês já virado.
  { key: "bolten-apuracao", schedule: { monthly: { day: 1, at: "07:00" } } },
];

for (const job of SCHEDULED_JOBS) assertValidSchedule(job.schedule);

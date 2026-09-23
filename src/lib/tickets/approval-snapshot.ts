/**
 * Os termos do encaminhamento, congelados na EMISSÃO do pedido de aprovação.
 *
 * O problema que isto resolve (auditoria F4): o escalonamento lia
 * `TicketApproverConfig` AO VIVO a cada ciclo. Um pedido pendente há 40h, com
 * prazo de 48h, ganhava um mês inteiro se alguém mudasse o prazo para 720h; e
 * perdia o encaminhamento se o 2º aprovador fosse removido. É exatamente o
 * efeito retroativo que a regra do adendo 2B proíbe — o mesmo princípio de
 * `approvalModeAtTriage`, que já congela a modalidade.
 *
 * O que é congelado, e por quê cada peça:
 *
 * - `responseHours` e `businessHoursOnly` — o prazo e o regime de contagem que
 *   o aprovador principal viu prometidos;
 * - `secondaryEmail` — QUEM receberá, se o prazo vencer. Trocar ou remover o
 *   secundário depois não redireciona nem cancela um pedido que já existe;
 * - `dueAt` — o INSTANTE de vencimento, já calculado com as horas úteis do
 *   espaço daquele momento (dias, horário e fuso incluídos). Um instante
 *   absoluto, como `Ticket.triageDueAt`: promessa feita não se reagenda, nem
 *   quando o expediente do espaço muda.
 *
 * Puro: recebe a configuração e o relógio, devolve o que gravar. Quem grava é
 * `createApprovalToken`, no INSERT — e é o ÚNICO ponto de escrita.
 */

import { approvalDeadline, type BusinessWindow } from "./approval-deadline";

/** O mínimo da configuração que o congelamento precisa ler. */
export interface ApprovalTermsSource extends BusinessWindow {
  responseDeadlineHours: number;
  secondaryEmail: string | null;
}

export interface ApprovalEscalationSnapshot {
  /** Quando o snapshot foi tirado. É o MARCADOR de "não é legado". */
  takenAt: Date;
  responseHours: number;
  businessHoursOnly: boolean;
  /** Nulo = o espaço não tinha 2º aprovador. É uma escolha válida, não erro. */
  secondaryEmail: string | null;
  /**
   * Quando o pedido vence. Nulo sem 2º aprovador: não há para quem
   * encaminhar, então não há vencimento a vigiar.
   */
  dueAt: Date | null;
}

/**
 * Tira o snapshot. O resultado é congelado (`Object.freeze`): quem o recebe
 * não consegue alterá-lo antes de gravar, o que torna a imutabilidade
 * verdadeira também dentro do processo.
 */
export function snapshotApprovalTerms(
  config: ApprovalTermsSource,
  now: Date,
): Readonly<ApprovalEscalationSnapshot> {
  const secondaryEmail = config.secondaryEmail?.trim().toLowerCase() || null;
  return Object.freeze({
    takenAt: new Date(now.getTime()),
    responseHours: config.responseDeadlineHours,
    businessHoursOnly: config.countBusinessHoursOnly,
    secondaryEmail,
    // A contagem usa a janela do espaço NESTE instante — e só neste.
    dueAt: secondaryEmail
      ? approvalDeadline(now, config.responseDeadlineHours, {
          businessDays: [...config.businessDays],
          businessStart: config.businessStart,
          businessEnd: config.businessEnd,
          timezone: config.timezone,
          countBusinessHoursOnly: config.countBusinessHoursOnly,
        })
      : null,
  });
}

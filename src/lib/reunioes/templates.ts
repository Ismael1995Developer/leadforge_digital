/**
 * Templates BUILT-IN de reunião — reutilizáveis em todos os espaços.
 *
 * São 3 modelos prontos. O usuário pode duplicá-los e customizar (salvos como
 * MeetingTemplate no banco). A referência de um built-in é o seu `slug`.
 *
 * Seguro para client e server.
 */

import type { MeetingTemplateDTO } from "./types";

/**
 * Modelos prontos. `ref` = slug estável (não muda). Perguntas com type
 * text/textarea/select; itens de checklist pré-carregados que a reunião já
 * começa exibindo (o facilitador marca/edita/adiciona ao vivo).
 */
export const BUILTIN_TEMPLATES: MeetingTemplateDTO[] = [
  {
    ref: "alinhamento",
    name: "Alinhamento / Daily",
    description: "Rodada rápida de status, próximos passos e bloqueios.",
    builtin: true,
    questions: [
      {
        id: "participantes",
        label: "Participantes",
        type: "text",
        hint: "Quem está na reunião",
      },
      {
        id: "objetivo",
        label: "Objetivo do encontro",
        type: "textarea",
        hint: "Em uma frase, o que precisa sair daqui",
      },
      {
        id: "bloqueios",
        label: "Bloqueios / riscos",
        type: "textarea",
      },
    ],
    defaultItems: [
      { text: "O que foi feito desde o último encontro" },
      { text: "O que será feito até o próximo" },
      { text: "Impedimentos a resolver" },
    ],
  },
  {
    ref: "cliente",
    name: "Reunião com Cliente / Kickoff",
    description: "Alinhar objetivo, escopo, prazos e responsáveis do projeto.",
    builtin: true,
    questions: [
      {
        id: "cliente",
        label: "Cliente / Projeto",
        type: "text",
        required: true,
      },
      {
        id: "participantes",
        label: "Participantes",
        type: "text",
      },
      {
        id: "objetivo",
        label: "Objetivo principal",
        type: "textarea",
        required: true,
      },
      {
        id: "escopo",
        label: "Escopo acordado",
        type: "textarea",
      },
      {
        id: "prazo",
        label: "Prazo esperado",
        type: "text",
        hint: "Data ou janela de entrega",
      },
    ],
    defaultItems: [
      { text: "Confirmar objetivo e expectativas" },
      { text: "Definir escopo e entregáveis" },
      { text: "Levantar acessos e materiais necessários" },
      { text: "Definir responsáveis e prazos" },
      { text: "Agendar próximo ponto de contato" },
    ],
  },
  {
    ref: "planejamento",
    name: "Planejamento / Retrospectiva",
    description: "O que manter, o que mudar e as ações do próximo ciclo.",
    builtin: true,
    questions: [
      {
        id: "periodo",
        label: "Período / Ciclo",
        type: "text",
        hint: "Ex.: Sprint 12, Junho/2026",
      },
      {
        id: "participantes",
        label: "Participantes",
        type: "text",
      },
      {
        id: "resultado",
        label: "Resultado do ciclo",
        type: "textarea",
      },
    ],
    defaultItems: [
      { text: "O que deu certo (manter)" },
      { text: "O que atrapalhou (mudar)" },
      { text: "Ações para o próximo ciclo" },
    ],
  },
];

/** Busca um built-in pelo slug. */
export function getBuiltin(slug: string): MeetingTemplateDTO | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.ref === slug);
}

/**
 * Modelos BUILT-IN de checklist — reutilizáveis em todos os espaços.
 *
 * O usuário pode duplicá-los e customizar (salvos como ChecklistTemplate no
 * banco). A referência de um built-in é o seu `slug`, estável — não muda.
 * Protegidos contra exclusão definitiva por não serem linhas do banco.
 *
 * Seguro para client e server.
 */

import type { ChecklistTemplateDTO } from "./types";

export const BUILTIN_CHECKLIST_TEMPLATES: ChecklistTemplateDTO[] = [
  {
    ref: "desenvolvimento-software",
    name: "Desenvolvimento de software",
    description: "Do levantamento de requisitos até validar em produção.",
    category: "Desenvolvimento",
    builtin: true,
    active: true,
    items: [
      { text: "Levantar requisitos" },
      { text: "Analisar impacto no sistema" },
      { text: "Definir critérios de aceite" },
      { text: "Criar ou ajustar banco de dados" },
      { text: "Implementar backend" },
      { text: "Implementar frontend" },
      { text: "Realizar testes" },
      { text: "Revisar segurança e permissões" },
      { text: "Validar em homologação" },
      { text: "Registrar documentação" },
      { text: "Publicar em produção" },
      { text: "Validar funcionamento após publicação" },
    ],
  },
  {
    ref: "correcao-falha",
    name: "Correção de falha",
    description: "Do diagnóstico à publicação e monitoramento da correção.",
    category: "Desenvolvimento",
    builtin: true,
    active: true,
    items: [
      { text: "Reproduzir a falha" },
      { text: "Registrar evidências" },
      { text: "Identificar a causa" },
      { text: "Avaliar impacto" },
      { text: "Criar a correção" },
      { text: "Executar testes" },
      { text: "Validar possíveis regressões" },
      { text: "Publicar a correção" },
      { text: "Monitorar o funcionamento" },
      { text: "Documentar a solução" },
    ],
  },
  {
    ref: "power-automate",
    name: "Power Automate",
    description: "Criação/ajuste de fluxos, do mapeamento à documentação.",
    category: "Automação",
    builtin: true,
    active: true,
    items: [
      { text: "Analisar a regra de negócio" },
      { text: "Mapear gatilho e ações" },
      { text: "Validar conexões" },
      { text: "Conferir nomes das ações" },
      { text: "Criar ou ajustar expressões" },
      { text: "Tratar valores vazios e tipos de dados" },
      { text: "Configurar tratamento de falhas" },
      { text: "Executar teste controlado" },
      { text: "Validar histórico de execução" },
      { text: "Documentar o fluxo" },
    ],
  },
  {
    ref: "integracao-sistemas",
    name: "Integração de sistemas",
    description: "Mapeamento de campos, implementação e validação no destino.",
    category: "Automação",
    builtin: true,
    active: true,
    items: [
      { text: "Confirmar sistemas envolvidos" },
      { text: "Validar credenciais e permissões" },
      { text: "Mapear campos" },
      { text: "Definir identificadores únicos" },
      { text: "Validar formatos e tipos de dados" },
      { text: "Implementar integração" },
      { text: "Criar logs" },
      { text: "Tratar erros e tentativas" },
      { text: "Testar com dados controlados" },
      { text: "Validar dados no destino" },
      { text: "Documentar o processo" },
    ],
  },
  {
    ref: "campanha-marketing",
    name: "Campanha de marketing",
    description: "Do objetivo e público à publicação e análise de resultados.",
    category: "Marketing",
    builtin: true,
    active: true,
    items: [
      { text: "Definir objetivo" },
      { text: "Definir público" },
      { text: "Preparar criativos" },
      { text: "Criar títulos e descrições" },
      { text: "Configurar orçamento" },
      { text: "Configurar localização" },
      { text: "Validar link ou formulário" },
      { text: "Revisar rastreamento" },
      { text: "Publicar campanha" },
      { text: "Acompanhar resultados" },
      { text: "Registrar análise e melhorias" },
    ],
  },
  {
    ref: "cadastro-produto",
    name: "Cadastro ou atualização de produto",
    description:
      "Conferência de dados, imagens e integração antes de publicar.",
    category: "Produto",
    builtin: true,
    active: true,
    items: [
      { text: "Validar SKU" },
      { text: "Validar EAN" },
      { text: "Conferir descrição" },
      { text: "Conferir categoria" },
      { text: "Conferir preço" },
      { text: "Conferir estoque" },
      { text: "Validar imagens" },
      { text: "Validar integração" },
      { text: "Publicar atualização" },
      { text: "Conferir o resultado no canal" },
    ],
  },
];

/** Busca um built-in pelo slug. */
export function getBuiltinChecklistTemplate(
  slug: string,
): ChecklistTemplateDTO | undefined {
  return BUILTIN_CHECKLIST_TEMPLATES.find((t) => t.ref === slug);
}

/**
 * Tipos do módulo de Modelos de Checklist — reutilizável em qualquer tarefa,
 * evita recadastrar os mesmos itens (ex.: "Correção de falha").
 *
 * Mesmo padrão de Back_end/src/lib/reunioes (MeetingTemplate): há modelos built-in
 * (código, protegidos contra exclusão) e modelos customizados (banco). Um
 * `ref` estável identifica ambos — slug do built-in ou id do banco.
 *
 * Seguro para client e server (sem dependências de runtime).
 */

/** Item pré-carregado de um modelo. */
export interface ChecklistTemplateItem {
  text: string;
}

/** Modelo built-in (código) ou customizado (banco), normalizado para a UI. */
export interface ChecklistTemplateDTO {
  /** Referência estável: slug do built-in ou id do banco. */
  ref: string;
  name: string;
  description?: string;
  category?: string;
  items: ChecklistTemplateItem[];
  /** true = built-in de código (não pode ser apagado, só duplicado/desativado). */
  builtin: boolean;
  /** Escopo do modelo customizado: espaço específico ou todos (null). */
  space?: string | null;
  active: boolean;
}

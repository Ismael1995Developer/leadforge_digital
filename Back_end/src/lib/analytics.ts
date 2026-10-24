/**
 * @deprecated Este arquivo foi movido para Back_end/src/lib/tracking/
 *
 * Por favor, use:
 * - import { GA_TRACKING_ID } from "@backend/lib/tracking/config"
 * - import { pageview, event, ... } from "@backend/lib/tracking/analytics"
 *
 * Ou use o export centralizado:
 * - import * from "@backend/lib/tracking"
 *
 * Esta exportação está aqui apenas para compatibilidade com código existente.
 * Será removida em versões futuras.
 */

// Re-export para compatibilidade
export * from "./tracking";

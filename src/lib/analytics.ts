/**
 * @deprecated Este arquivo foi movido para src/lib/tracking/
 * 
 * Por favor, use:
 * - import { GA_TRACKING_ID } from "@/lib/tracking/config"
 * - import { pageview, event, ... } from "@/lib/tracking/analytics"
 * 
 * Ou use o export centralizado:
 * - import * from "@/lib/tracking"
 * 
 * Esta exportação está aqui apenas para compatibilidade com código existente.
 * Será removida em versões futuras.
 */

// Re-export para compatibilidade
export * from "./tracking";

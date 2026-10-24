/**
 * Ponto de entrada da abstração de canais. Exporta o canal ativo — trocar de
 * provedor no futuro = mudar só esta linha (mesmo padrão de
 * `Back_end/src/lib/pagamentos/index.ts`). Hoje nenhuma rota importa `activeChannel`
 * (fundação preparada, não ativada) — todas continuam usando `../gateway.ts`
 * diretamente, sem mudança de comportamento.
 */

import { baileysChannel } from "./baileys-adapter";
import type { ChannelProvider } from "./types";

export const activeChannel: ChannelProvider = baileysChannel;

export * from "./types";

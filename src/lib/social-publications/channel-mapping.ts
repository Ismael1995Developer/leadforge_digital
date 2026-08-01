/**
 * Ponte entre o canal do job (SocialPublicationChannel) e a plataforma da
 * integração do cliente (IntegrationPlatform, lib/integracoes) — os dois
 * enums já existem por razões diferentes (um descreve "pra onde este job
 * publica", o outro "que tipo de conta o cliente conectou") e não devem virar
 * um só. Função pura.
 */

export type SocialPublicationChannelValue = "FACEBOOK" | "INSTAGRAM";
export type MetaIntegrationPlatform = "FACEBOOK_PAGE" | "INSTAGRAM";

export function channelToIntegrationPlatform(
  channel: SocialPublicationChannelValue,
): MetaIntegrationPlatform {
  switch (channel) {
    case "FACEBOOK":
      return "FACEBOOK_PAGE";
    case "INSTAGRAM":
      return "INSTAGRAM";
  }
}

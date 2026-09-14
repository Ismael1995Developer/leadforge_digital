export type SocialPublishingProviderKind = "LEGACY" | "POSTIZ";

export type SocialPublishingNetwork = "FACEBOOK" | "INSTAGRAM" | "UNSUPPORTED";

export interface SocialPublishingConnectionResult {
  connected: boolean;
  status:
    | "CONNECTED"
    | "NOT_CONFIGURED"
    | "AUTH"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "RATE_LIMIT"
    | "PROVIDER"
    | "NETWORK";
  message: string;
}

export interface SocialPublishingChannel {
  externalIntegrationId: string;
  provider: string;
  network: SocialPublishingNetwork;
  displayName: string;
  picture: string | null;
  connected: boolean;
  status: "CONNECTED" | "DISABLED";
  supported: boolean;
}

export interface CreateTextPostInput {
  externalIntegrationId: string;
  network: "FACEBOOK";
  content: string;
  publishAt?: Date;
}

export interface CreateTextPostResult {
  externalPostId: string;
  externalIntegrationId: string;
  status: "SUBMITTED";
}

/** Contrato mínimo usado nesta fase. Upload/status entram só quando houver uso. */
export interface SocialPublishingProvider {
  readonly kind: "POSTIZ";
  testConnection(): Promise<SocialPublishingConnectionResult>;
  listChannels(groupId: string): Promise<SocialPublishingChannel[]>;
  createTextPost(input: CreateTextPostInput): Promise<CreateTextPostResult>;
}

/**
 * Notificações NATIVAS do navegador (Fase 12) — camada fina sobre a
 * `Notification` API do browser, consumida pelo `NotificationBell`. Nunca é
 * fonte de verdade: só "ecoa" uma `Notification` da Central
 * (`lib/notificacoes/repository.ts`) já descoberta via polling. Não cria
 * nenhuma notificação nova nem duplica a tabela.
 *
 * Três responsabilidades, deliberadamente sem depender de React:
 * - Permissão: ler o estado atual e pedir (só quando o CALLER decidir — esta
 *   função nunca é chamada automaticamente ao carregar, ver `NotificationBell`).
 * - Exibir: `showBrowserNotification`, sempre defensivo (nunca lança — mesmo
 *   padrão de `WhatsAppProvider.tsx`, que já usa a API nativa pra mensagens
 *   novas: `typeof Notification !== "undefined"` + `try/catch`).
 * - Deduplicação entre polls/reloads/abas: `SeenTracker`, com um limite fixo
 *   de IDs guardados em localStorage (nunca ilimitado) e sincronização entre
 *   abas via `BroadcastChannel` (best-effort — se o navegador não suportar,
 *   cada aba só deixa de sincronizar com as outras, nunca quebra sozinha).
 */

export type BrowserNotificationPermission =
  | "default"
  | "granted"
  | "denied"
  | "unsupported";

function hasNotificationApi(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Estado atual — nunca solicita nada, só lê. Seguro de chamar em qualquer render. */
export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (!hasNotificationApi()) return "unsupported";
  return Notification.permission as BrowserNotificationPermission;
}

/**
 * Pede permissão ao navegador — SÓ deve ser chamada a partir de uma ação
 * explícita do usuário (clique em "Ativar notificações do navegador"), nunca
 * automaticamente ao montar/carregar a página (Regra 1 do briefing). Nunca
 * lança: se o navegador rejeitar a chamada por algum motivo, devolve o
 * estado atual em vez de derrubar quem chamou.
 */
export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!hasNotificationApi()) return "unsupported";
  try {
    const result = await Notification.requestPermission();
    return result as BrowserNotificationPermission;
  } catch {
    return getBrowserNotificationPermission();
  }
}

export interface ShowBrowserNotificationOptions {
  /** Agrupa/substitui popups da MESMA origem (ex.: o próprio id da Notification). */
  tag?: string;
  onClick?: () => void;
}

/**
 * Mostra uma notificação nativa. Nunca lança e nunca insere HTML — `title`/
 * `message` viram só `body` de uma `Notification` real do navegador, que já
 * não interpreta marcação (Regra 5/7 do briefing). No-op silencioso se a API
 * não existir, a permissão não estiver concedida, ou o navegador rejeitar a
 * chamada por qualquer motivo — falha aqui nunca pode quebrar o sino.
 */
export function showBrowserNotification(
  title: string,
  message: string,
  options: ShowBrowserNotificationOptions = {},
): void {
  if (!hasNotificationApi()) return;
  if (Notification.permission !== "granted") return;
  try {
    const notification = new Notification(title, {
      body: message,
      tag: options.tag,
    });
    if (options.onClick) {
      const onClick = options.onClick;
      notification.onclick = () => {
        try {
          onClick();
        } finally {
          notification.close();
        }
      };
    }
  } catch {
    // Navegador recusou (ex.: contexto não seguro, quota) — engolir.
  }
}

// ---------------------------------------------------------------------------
// Deduplicação — baseline + "já mostrado", com limite e sync entre abas.
// ---------------------------------------------------------------------------

const SEEN_STORAGE_KEY = "leadforge:notificacoes:vistas";
const BROADCAST_CHANNEL_NAME = "leadforge:notificacoes";
/** Nunca ilimitado (Regra 4 do briefing) — guarda só os IDs mais recentes. */
export const MAX_SEEN_IDS = 200;

function readSeenIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function writeSeenIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // localStorage indisponível (modo privado, quota) — perde só o dedup
    // entre reloads/abas; a sessão atual continua funcionando via memória.
  }
}

export interface SeenTracker {
  hasSeen(id: string): boolean;
  /** Marca como visto, persiste (capado) e avisa outras abas (best-effort). */
  markSeen(id: string): void;
  /** Fecha o canal entre abas — chamar no cleanup do componente. */
  destroy(): void;
}

/**
 * Cria um tracker de "já mostrado" — carrega o que já existia em
 * localStorage (sobrevive a reload) e escuta outras abas via
 * `BroadcastChannel` (sobrevive a múltiplas abas abertas ao mesmo tempo).
 * Sem suporte a `BroadcastChannel`, a aba simplesmente não sincroniza com as
 * outras em tempo real — o localStorage compartilhado ainda evita a maioria
 * das duplicatas na próxima leitura (nunca introduz infraestrutura nova além
 * disso, conforme o briefing pede).
 */
export function createSeenTracker(): SeenTracker {
  const ids = new Set(readSeenIds());
  let channel: BroadcastChannel | null = null;

  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const id = (event.data as { id?: unknown })?.id;
        if (typeof id === "string") ids.add(id);
      };
    }
  } catch {
    channel = null;
  }

  return {
    hasSeen: (id) => ids.has(id),
    markSeen: (id) => {
      if (ids.has(id)) return;
      ids.add(id);
      // Corta os mais antigos primeiro — Set preserva ordem de inserção.
      while (ids.size > MAX_SEEN_IDS) {
        const oldest = ids.values().next().value;
        if (oldest === undefined) break;
        ids.delete(oldest);
      }
      writeSeenIds(Array.from(ids));
      try {
        channel?.postMessage({ id });
      } catch {
        // Canal indisponível/fechado — a aba atual já marcou localmente.
      }
    },
    destroy: () => {
      try {
        channel?.close();
      } catch {
        /* noop */
      }
    },
  };
}

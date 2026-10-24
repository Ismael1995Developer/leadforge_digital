// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
  createSeenTracker,
  MAX_SEEN_IDS,
} from "./browserNotifications";

/** Mock mínimo da `Notification` API do navegador — jsdom não implementa
 *  nenhuma (confirmado: `"Notification" in window` é false por padrão),
 *  então todo teste que precisa dela stuba explicitamente aqui. */
class MockNotification {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn(
    async (): Promise<NotificationPermission> => MockNotification.permission,
  );
  static instances: MockNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    public title: string,
    public options?: NotificationOptions,
  ) {
    MockNotification.instances.push(this);
  }
}

/** Mock mínimo de `BroadcastChannel` — simula o comportamento real de
 *  broadcast entre TODAS as instâncias com o mesmo nome (inclusive as
 *  criadas depois), sem nenhuma dependência externa. */
class MockBroadcastChannel {
  private static channels: Map<string, Set<MockBroadcastChannel>> = new Map();
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor(public name: string) {
    const set = MockBroadcastChannel.channels.get(name) ?? new Set();
    set.add(this);
    MockBroadcastChannel.channels.set(name, set);
  }
  postMessage(data: unknown) {
    const set = MockBroadcastChannel.channels.get(this.name);
    if (!set) return;
    for (const channel of set) {
      if (channel === this) continue; // nunca ecoa pra si mesma
      channel.onmessage?.({ data } as MessageEvent);
    }
  }
  close() {
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getBrowserNotificationPermission", () => {
  it("sem a API do navegador (ambiente sem suporte) → 'unsupported'", () => {
    expect(getBrowserNotificationPermission()).toBe("unsupported");
  });

  it("com a API presente, reflete Notification.permission", () => {
    MockNotification.permission = "granted";
    vi.stubGlobal("Notification", MockNotification);
    expect(getBrowserNotificationPermission()).toBe("granted");
  });
});

describe("requestBrowserNotificationPermission", () => {
  it("sem suporte → 'unsupported', nunca chama nada", async () => {
    const result = await requestBrowserNotificationPermission();
    expect(result).toBe("unsupported");
  });

  it("chama Notification.requestPermission() e devolve o resultado", async () => {
    MockNotification.permission = "default";
    MockNotification.requestPermission = vi.fn(async () => "granted");
    vi.stubGlobal("Notification", MockNotification);

    const result = await requestBrowserNotificationPermission();

    expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(result).toBe("granted");
  });

  it("se o navegador rejeitar a chamada, não lança — devolve o estado atual", async () => {
    MockNotification.permission = "denied";
    MockNotification.requestPermission = vi.fn(async () => {
      throw new Error("rejeitado pelo navegador");
    });
    vi.stubGlobal("Notification", MockNotification);

    await expect(requestBrowserNotificationPermission()).resolves.toBe(
      "denied",
    );
  });
});

describe("showBrowserNotification", () => {
  it("sem suporte → não lança, não cria nada", () => {
    expect(() => showBrowserNotification("Título", "Mensagem")).not.toThrow();
  });

  it("permissão não concedida (default) → nenhum popup", () => {
    MockNotification.permission = "default";
    const ctor = vi.fn(function (
      this: MockNotification,
      title: string,
      options?: NotificationOptions,
    ) {
      Object.assign(this, new MockNotification(title, options));
    }) as unknown as typeof MockNotification;
    vi.stubGlobal("Notification", ctor);

    showBrowserNotification("Título", "Mensagem");

    expect(ctor).not.toHaveBeenCalled();
  });

  it("permissão negada → nenhum popup", () => {
    MockNotification.permission = "denied";
    const ctor = vi.fn() as unknown as typeof MockNotification;
    Object.assign(ctor, { permission: "denied" });
    vi.stubGlobal("Notification", ctor);

    showBrowserNotification("Título", "Mensagem");

    expect(ctor).not.toHaveBeenCalled();
  });

  it("granted → cria a notificação com título/mensagem como TEXTO puro, mesmo com marcação HTML", () => {
    const created: { title: string; options?: NotificationOptions }[] = [];
    function Ctor(this: unknown, title: string, options?: NotificationOptions) {
      created.push({ title, options });
      return Object.assign(this as object, {
        onclick: null,
        close: vi.fn(),
      });
    }
    Ctor.permission = "granted";
    vi.stubGlobal("Notification", Ctor as unknown as typeof Notification);

    const maliciousTitle = "<img src=x onerror=alert(1)>";
    const maliciousMessage = "<script>window.__pwned = true;</script>";
    showBrowserNotification(maliciousTitle, maliciousMessage, { tag: "n1" });

    expect(created).toHaveLength(1);
    // A string chega EXATAMENTE como recebida — a Notification API nativa
    // nunca interpreta o conteúdo como HTML (é um popup do SO, não DOM).
    expect(created[0].title).toBe(maliciousTitle);
    expect(created[0].options?.body).toBe(maliciousMessage);
    expect(created[0].options?.tag).toBe("n1");
    expect(
      (window as unknown as { __pwned?: boolean }).__pwned,
    ).toBeUndefined();
  });

  it("onClick é chamado ao clicar, e a notificação fecha depois", () => {
    MockNotification.permission = "granted";
    MockNotification.instances = [];
    vi.stubGlobal("Notification", MockNotification);

    const onClick = vi.fn();
    showBrowserNotification("Título", "Mensagem", { onClick });

    expect(MockNotification.instances).toHaveLength(1);
    const instance = MockNotification.instances[0];
    instance.onclick?.();

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(instance.close).toHaveBeenCalledTimes(1);
  });

  it("se o navegador lançar ao construir a notificação, não propaga o erro (Regra 7)", () => {
    function ThrowingCtor() {
      throw new Error("contexto não seguro");
    }
    ThrowingCtor.permission = "granted";
    vi.stubGlobal(
      "Notification",
      ThrowingCtor as unknown as typeof Notification,
    );

    expect(() => showBrowserNotification("Título", "Mensagem")).not.toThrow();
  });
});

describe("createSeenTracker — deduplicação (Fase 12)", () => {
  it("um id recém-criado nunca foi visto", () => {
    const tracker = createSeenTracker();
    expect(tracker.hasSeen("n1")).toBe(false);
    tracker.destroy();
  });

  it("markSeen faz hasSeen passar a devolver true", () => {
    const tracker = createSeenTracker();
    tracker.markSeen("n1");
    expect(tracker.hasSeen("n1")).toBe(true);
    tracker.destroy();
  });

  it("persiste em localStorage — um novo tracker (ex.: após reload) já reconhece IDs antigos", () => {
    const first = createSeenTracker();
    first.markSeen("n1");
    first.destroy();

    const second = createSeenTracker();
    expect(second.hasSeen("n1")).toBe(true);
    second.destroy();
  });

  it(`nunca guarda mais que ${MAX_SEEN_IDS} ids (armazenamento limitado, não ilimitado)`, () => {
    const tracker = createSeenTracker();
    for (let i = 0; i < MAX_SEEN_IDS + 50; i++) {
      tracker.markSeen(`n${i}`);
    }
    // O mais antigo (n0) foi descartado; os mais recentes continuam.
    expect(tracker.hasSeen("n0")).toBe(false);
    expect(tracker.hasSeen(`n${MAX_SEEN_IDS + 49}`)).toBe(true);

    const raw = window.localStorage.getItem("leadforge:notificacoes:vistas");
    const stored = JSON.parse(raw ?? "[]");
    expect(stored.length).toBeLessThanOrEqual(MAX_SEEN_IDS);
    tracker.destroy();
  });

  it("localStorage indisponível (ex.: modo privado) não lança — dedup só fica restrito à sessão atual", () => {
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      const tracker = createSeenTracker();
      expect(() => tracker.markSeen("n1")).not.toThrow();
      expect(tracker.hasSeen("n1")).toBe(true); // continua válido em memória
      tracker.destroy();
    } finally {
      window.localStorage.setItem = original;
    }
  });

  it("multi-aba: markSeen numa aba propaga via BroadcastChannel pra outra (sync simples entre abas)", () => {
    vi.stubGlobal(
      "BroadcastChannel",
      MockBroadcastChannel as unknown as typeof BroadcastChannel,
    );

    const tabA = createSeenTracker();
    const tabB = createSeenTracker();

    expect(tabB.hasSeen("n1")).toBe(false);
    tabA.markSeen("n1");
    expect(tabB.hasSeen("n1")).toBe(true); // outra aba já sabe, sem precisar reler storage

    tabA.destroy();
    tabB.destroy();
  });

  it("sem suporte a BroadcastChannel, a aba continua funcionando sozinha (degrada, não quebra)", () => {
    const tracker = createSeenTracker(); // ambiente sem BroadcastChannel (jsdom padrão)
    expect(() => tracker.markSeen("n1")).not.toThrow();
    expect(tracker.hasSeen("n1")).toBe(true);
    tracker.destroy();
  });
});

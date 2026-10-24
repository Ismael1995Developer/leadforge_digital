import { describe, expect, it } from "vitest";
import {
  activeDayKey,
  creditSeconds,
  describeClient,
  formatActiveSeconds,
  HEARTBEAT_SECONDS,
  isStale,
  MAX_CREDIT_SECONDS,
  presenceStatus,
  userStatus,
} from "./presence";

const T0 = new Date("2026-09-16T12:00:00.000Z");
const at = (segundos: number) => new Date(T0.getTime() + segundos * 1000);

describe("presenceStatus", () => {
  it("sinal recente é ONLINE; sinal parado vira INATIVO e depois OFFLINE", () => {
    const sessao = { lastSeenAt: T0 };
    expect(presenceStatus(sessao, at(30))).toBe("ONLINE");
    expect(presenceStatus(sessao, at(180))).toBe("ONLINE"); // limite da janela
    expect(presenceStatus(sessao, at(181))).toBe("INATIVO");
    expect(presenceStatus(sessao, at(30 * 60))).toBe("INATIVO");
    expect(presenceStatus(sessao, at(30 * 60 + 1))).toBe("OFFLINE");
  });

  it("sessão encerrada ou revogada é OFFLINE, por mais recente que seja o sinal", () => {
    expect(presenceStatus({ lastSeenAt: T0, endedAt: T0 }, at(1))).toBe(
      "OFFLINE",
    );
    expect(presenceStatus({ lastSeenAt: T0, revokedAt: T0 }, at(1))).toBe(
      "OFFLINE",
    );
  });
});

describe("userStatus — vários dispositivos", () => {
  it("vale o melhor status entre os dispositivos", () => {
    const parado = { lastSeenAt: T0 };
    const ativo = { lastSeenAt: at(600) };
    expect(userStatus([parado, ativo], at(620))).toBe("ONLINE");
    expect(userStatus([parado], at(620))).toBe("INATIVO");
    expect(userStatus([], at(620))).toBe("OFFLINE");
  });
});

describe("creditSeconds — o tempo não multiplica", () => {
  it("credita o intervalo desde a última batida", () => {
    expect(creditSeconds(T0, at(HEARTBEAT_SECONDS))).toBe(60);
  });

  it("duas abas batendo juntas: a segunda credita ~0", () => {
    // A 1ª batida move o lastSeenAt para agora; a 2ª, no mesmo instante, não
    // acha tempo novo para creditar. É isso que impede 10 abas contarem 10x.
    const primeira = creditSeconds(T0, at(60));
    const segunda = creditSeconds(at(60), at(60));
    expect(primeira).toBe(60);
    expect(segunda).toBe(0);
  });

  it("aba que voltou depois de horas credita no máximo o teto", () => {
    expect(creditSeconds(T0, at(6 * 3600))).toBe(MAX_CREDIT_SECONDS);
  });

  it("relógio para trás nunca credita negativo", () => {
    expect(creditSeconds(at(60), T0)).toBe(0);
  });
});

describe("isStale", () => {
  it("só o que passou da janela de inatividade é varrido", () => {
    expect(isStale({ lastSeenAt: T0 }, at(30 * 60))).toBe(false);
    expect(isStale({ lastSeenAt: T0 }, at(30 * 60 + 1))).toBe(true);
    // Já encerrada não precisa ser encerrada de novo.
    expect(isStale({ lastSeenAt: T0, endedAt: T0 }, at(99999))).toBe(false);
  });
});

describe("activeDayKey — fuso da operação, não UTC", () => {
  it("02:00 UTC ainda é o dia anterior em São Paulo", () => {
    expect(activeDayKey(new Date("2026-09-16T02:00:00.000Z"))).toBe(
      "2026-09-15",
    );
    expect(activeDayKey(new Date("2026-09-16T12:00:00.000Z"))).toBe(
      "2026-09-16",
    );
  });
});

describe("describeClient — resumo, nunca fingerprint", () => {
  it("reduz o User-Agent a navegador e sistema", () => {
    expect(
      describeClient(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36",
      ),
    ).toBe("Chrome · Windows");
    expect(
      describeClient(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1 Version/17.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari · iOS");
    expect(describeClient(null)).toBe("Desconhecido");
  });

  it("não devolve o User-Agent cru nem versões detalhadas", () => {
    const resumo = describeClient(
      "Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0.1234.567",
    );
    expect(resumo).toBe("Firefox · Linux");
    expect(resumo).not.toContain("131.0");
    expect(resumo).not.toContain("Mozilla");
  });
});

describe("formatActiveSeconds", () => {
  it("minutos abaixo de 1h, horas com uma casa acima", () => {
    expect(formatActiveSeconds(0)).toBe("0 min");
    expect(formatActiveSeconds(90)).toBe("2 min");
    expect(formatActiveSeconds(3600)).toBe("1,0 h");
    expect(formatActiveSeconds(9000)).toBe("2,5 h");
  });
});

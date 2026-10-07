import { describe, expect, it, vi } from "vitest";
import { BoltenError } from "./errors";
import {
  BOLTEN_MAX_REQUESTS_PER_WINDOW,
  BOLTEN_RATE_WINDOW_MS,
  BoltenThrottle,
  getSharedBoltenThrottle,
} from "./throttle";

/** Relógio falso: `sleep` avança o tempo na hora, sem timer real. */
function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    sleeps,
  };
}

function throttleWith(
  clock: ReturnType<typeof fakeClock>,
  options: { maxWaitMs?: number } = {},
) {
  return new BoltenThrottle({ now: clock.now, sleep: clock.sleep, ...options });
}

/** Instantes em que cada chamada foi liberada, na ordem de liberação. */
async function grantTimes(
  throttle: BoltenThrottle,
  clock: ReturnType<typeof fakeClock>,
  count: number,
): Promise<number[]> {
  const times: number[] = [];
  await Promise.all(
    Array.from({ length: count }, () =>
      throttle.acquire().then(() => {
        times.push(clock.now());
      }),
    ),
  );
  return times;
}

describe("BoltenThrottle", () => {
  it("o padrão é 8 chamadas por 10 s — abaixo das ~10 que a Bolten aceita", () => {
    expect(BOLTEN_MAX_REQUESTS_PER_WINDOW).toBe(8);
    expect(BOLTEN_RATE_WINDOW_MS).toBe(10_000);
  });

  it("libera 8 na hora e faz a 9ª esperar a janela", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock);
    for (let i = 0; i < 8; i++) await throttle.acquire();
    expect(clock.sleeps).toEqual([]);

    await throttle.acquire();
    expect(clock.sleeps).toEqual([10_000]);
  });

  it("chamadas concorrentes não furam o limite em nenhuma janela de 10 s", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock, { maxWaitMs: 60_000 });

    const times = await grantTimes(throttle, clock, 25);

    expect(times).toHaveLength(25);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    }
    // Janela deslizante: a 9ª liberação depois de qualquer uma dista >= 10 s.
    for (let i = 0; i + 8 < times.length; i++) {
      expect(times[i + 8] - times[i]).toBeGreaterThanOrEqual(10_000);
    }
    const first = times[0];
    expect(times.filter((t) => t < first + 10_000)).toHaveLength(8);
  });

  it("vaga liberada pela janela volta a ser usada sem espera", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock);
    for (let i = 0; i < 8; i++) await throttle.acquire();
    clock.advance(10_000);
    for (let i = 0; i < 8; i++) await throttle.acquire();
    expect(clock.sleeps).toEqual([]);
  });

  it("recusa com RATE_LIMIT local em vez de esperar além do teto, sem travar a fila", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock, { maxWaitMs: 5_000 });
    for (let i = 0; i < 8; i++) await throttle.acquire();

    const error = await throttle.acquire().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BoltenError);
    expect((error as BoltenError).code).toBe("RATE_LIMIT");
    expect((error as BoltenError).retryable).toBe(true);
    expect((error as BoltenError).retryAfterSeconds).toBe(10);
    expect(clock.sleeps).toEqual([]);

    clock.advance(10_000);
    await expect(throttle.acquire()).resolves.toBeUndefined();
  });

  it("depois de um 429 recusa na hora até a pausa acabar, sem gastar vaga", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock);
    throttle.coolDown(30);

    const error = await throttle.acquire().catch((e: unknown) => e);
    expect((error as BoltenError).code).toBe("RATE_LIMIT");
    expect((error as BoltenError).retryAfterSeconds).toBe(30);

    clock.advance(30_000);
    // As 8 vagas continuam inteiras: a recusa não contou como envio.
    for (let i = 0; i < 8; i++) await throttle.acquire();
    expect(clock.sleeps).toEqual([]);
  });

  it("uma pausa mais curta não encurta a que já está valendo", async () => {
    const clock = fakeClock();
    const throttle = throttleWith(clock);
    throttle.coolDown(30);
    throttle.coolDown(5);
    clock.advance(10_000);
    const error = await throttle.acquire().catch((e: unknown) => e);
    expect((error as BoltenError).retryAfterSeconds).toBe(20);
  });
});

describe("getSharedBoltenThrottle", () => {
  it("é um só por processo, mesmo se o módulo for carregado de novo", async () => {
    const first = getSharedBoltenThrottle();
    expect(getSharedBoltenThrottle()).toBe(first);

    vi.resetModules();
    const reloaded = await import("./throttle");
    expect(reloaded.getSharedBoltenThrottle()).toBe(first);
  });
});

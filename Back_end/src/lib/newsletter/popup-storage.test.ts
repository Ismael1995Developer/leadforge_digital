import { describe, expect, it } from "vitest";
import {
  NEWSLETTER_POPUP_KEY,
  NEWSLETTER_POPUP_TTL_MS,
  claimNewsletterPopup,
  newsletterPopupSeenRecently,
} from "./popup-storage";

const NOW = Date.UTC(2026, 9, 9, 12);
const DAY = 24 * 60 * 60 * 1000;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("claimNewsletterPopup", () => {
  it("primeira visita: libera e registra; a segunda não libera", () => {
    const s = memoryStorage();
    expect(claimNewsletterPopup(s, NOW)).toBe(true);
    expect(s.data[NEWSLETTER_POPUP_KEY]).toBe(String(NOW));
    expect(claimNewsletterPopup(s, NOW + 1000)).toBe(false);
    expect(claimNewsletterPopup(s, NOW + 30 * DAY)).toBe(false);
  });

  it("364 dias depois ainda não; 365 dias depois libera de novo", () => {
    const s = memoryStorage({ [NEWSLETTER_POPUP_KEY]: String(NOW) });
    expect(claimNewsletterPopup(s, NOW + 364 * DAY)).toBe(false);
    expect(claimNewsletterPopup(s, NOW + NEWSLETTER_POPUP_TTL_MS)).toBe(true);
  });

  it("valor ilegível ou no futuro conta como não exibido", () => {
    expect(newsletterPopupSeenRecently("abc", NOW)).toBe(false);
    expect(newsletterPopupSeenRecently(String(NOW + DAY), NOW)).toBe(false);
    expect(newsletterPopupSeenRecently(null, NOW)).toBe(false);
  });

  it("sem storage ou com storage que lança: não exibe (não saberia lembrar)", () => {
    expect(claimNewsletterPopup(null, NOW)).toBe(false);
    const quebrado = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(claimNewsletterPopup(quebrado, NOW)).toBe(false);
    // Lê, mas não consegue gravar: também não exibe.
    const semGravar = {
      getItem: () => null,
      setItem: () => {
        throw new Error("cheio");
      },
    };
    expect(claimNewsletterPopup(semGravar, NOW)).toBe(false);
  });
});

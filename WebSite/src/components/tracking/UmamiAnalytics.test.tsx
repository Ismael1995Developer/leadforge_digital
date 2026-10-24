// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import type { ScriptHTMLAttributes } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/script", () => ({
  default: ({
    strategy,
    ...props
  }: ScriptHTMLAttributes<HTMLScriptElement> & { strategy?: string }) => (
    <script data-strategy={strategy} {...props} />
  ),
}));

import { UmamiAnalytics } from "./UmamiAnalytics";

afterEach(cleanup);

describe("UmamiAnalytics", () => {
  it("carrega o site correto somente nos domínios oficiais", () => {
    render(<UmamiAnalytics />);

    const script = document.getElementById("umami-analytics");
    expect(script).toBeInTheDocument();
    expect(script).toHaveAttribute("src", "https://cloud.umami.is/script.js");
    expect(script).toHaveAttribute(
      "data-website-id",
      "2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9",
    );
    expect(script).toHaveAttribute(
      "data-domains",
      "leadforgedigital.com.br,www.leadforgedigital.com.br",
    );
    expect(script).toHaveAttribute(
      "data-before-send",
      "leadForgeUmamiBeforeSend",
    );
    expect(script).toHaveAttribute("data-exclude-search", "true");
    expect(script).toHaveAttribute("data-strategy", "afterInteractive");
  });

  it("bloqueia painel, autenticação e URLs com tokens", () => {
    render(<UmamiAnalytics />);

    const setup = document.getElementById("umami-before-send");
    expect(setup).toBeInTheDocument();
    expect(setup?.textContent).toContain('"/dashboard"');
    expect(setup?.textContent).toContain('"/proposta"');
    expect(setup?.textContent).toContain(
      '"/ferramentas/bio-instagram/resultado"',
    );

    new Function("window", setup?.textContent ?? "")(window);
    const trackingWindow = window as typeof window & {
      leadForgeUmamiBeforeSend?: (
        type: string,
        payload: { url: string },
      ) => { url: string } | false;
    };
    const beforeSend = trackingWindow.leadForgeUmamiBeforeSend;
    expect(beforeSend).toBeTypeOf("function");
    expect(beforeSend?.("event", { url: "/dashboard" })).toBe(false);
    expect(beforeSend?.("event", { url: "/proposta/token-secreto" })).toBe(
      false,
    );
    const publicPayload = { url: "/servicos" };
    expect(beforeSend?.("event", publicPayload)).toBe(publicPayload);
  });
});

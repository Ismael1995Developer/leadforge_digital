// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePathname, useSearchParams } from "next/navigation";
import { AnalyticsOnly } from "./PublicOnly";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
  useSearchParams: vi.fn(),
}));
afterEach(cleanup);

it.each([
  ["/login", "", false],
  ["/login/social", "", false],
  ["/cadastro/social", "", false],
  ["/recuperar-senha", "", false],
  ["/conta/seguranca", "", false],
  ["/checkout", "intencao=teste", false],
  ["/checkout", "plano=plus", true],
  ["/legispro", "", true],
] as const)("analytics em %s com %s", (path, query, allowed) => {
  vi.mocked(usePathname).mockReturnValue(path);
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams(query) as ReturnType<typeof useSearchParams>,
  );
  const view = render(
    <AnalyticsOnly>
      <span>medição</span>
    </AnalyticsOnly>,
  );
  expect(Boolean(view.queryByText("medição"))).toBe(allowed);
});

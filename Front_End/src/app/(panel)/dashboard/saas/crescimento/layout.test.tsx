import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { TabBar } from "@frontend/components/ui/TabBar";
import SaasGrowthLayout from "./layout";

/**
 * Bug-035: o layout é componente de SERVIDOR e o `TabBar` é de cliente. Tudo
 * o que atravessa essa fronteira precisa ser serializável: um componente
 * (função ou objeto `forwardRef`/`memo`, como os ícones do lucide) derruba a
 * rota em produção ("Functions cannot be passed directly to Client
 * Components"). Elemento JSX já renderizado pode.
 */
function findTabBar(node: ReactNode): ReactElement | null {
  if (!isValidElement(node)) return null;
  if (node.type === TabBar) return node;
  const children = (node.props as { children?: ReactNode }).children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findTabBar(child);
    if (found) return found;
  }
  return null;
}

function isComponentType(value: unknown): boolean {
  if (typeof value === "function") return true;
  if (value && typeof value === "object" && "$$typeof" in value) {
    const tag = (value as { $$typeof: symbol }).$$typeof;
    return (
      tag === Symbol.for("react.forward_ref") ||
      tag === Symbol.for("react.memo")
    );
  }
  return false;
}

describe("layout de Crescimento (Bug-035)", () => {
  it("só passa ao TabBar (cliente) valores serializáveis, nunca um componente", () => {
    const tabBar = findTabBar(SaasGrowthLayout({ children: null }));
    expect(tabBar).not.toBeNull();
    const items = (tabBar!.props as { items: Record<string, unknown>[] }).items;
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      for (const [key, value] of Object.entries(item)) {
        expect(isComponentType(value), `${String(item.label)}.${key}`).toBe(
          false,
        );
      }
    }
  });
});

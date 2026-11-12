"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { SAAS_PACKAGE_LABEL } from "@backend/lib/saas-catalog/labels";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";

export type PackageLabels = Record<SaasPackageCode, string>;

/**
 * Nome exibido dos planos (Feature-028.1): um nome por plano para a Gestão SaaS
 * inteira, vindo de `GET /api/painel/saas/rotulos-planos`. Enquanto carrega (ou
 * se a leitura falhar) vale o nome padrão — a tela nunca fica sem rótulo.
 */
let current: PackageLabels = { ...SAAS_PACKAGE_LABEL };
let loaded = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: PackageLabels) {
  current = next;
  listeners.forEach((listener) => listener());
}

async function fetchLabels(): Promise<void> {
  try {
    const res = await fetch("/api/painel/saas/rotulos-planos", {
      cache: "no-store",
    });
    if (!res.ok) return;
    const body = (await res.json()) as { labels?: Partial<PackageLabels> };
    emit({ ...SAAS_PACKAGE_LABEL, ...(body.labels ?? {}) });
    loaded = true;
  } catch {
    // mantém o padrão
  }
}

function ensureLoaded() {
  if (loaded || inflight) return;
  inflight = fetchLabels().finally(() => {
    inflight = null;
  });
}

/** Atualiza o cache depois de renomear (todas as telas abertas refletem). */
export function setPackageLabels(next: PackageLabels) {
  loaded = true;
  emit({ ...SAAS_PACKAGE_LABEL, ...next });
}

/** Só para testes. */
export function resetPackageLabelsForTest() {
  current = { ...SAAS_PACKAGE_LABEL };
  loaded = false;
  inflight = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePackageLabels(): PackageLabels {
  const labels = useSyncExternalStore(
    subscribe,
    () => current,
    () => SAAS_PACKAGE_LABEL,
  );
  useEffect(ensureLoaded, []);
  return labels;
}

export function useRenamePackage() {
  return useCallback(
    async (
      code: SaasPackageCode,
      label: string,
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const res = await fetch("/api/painel/saas/rotulos-planos", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [code]: label }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          labels?: PackageLabels;
          message?: string;
          error?: string;
        };
        if (!res.ok || !body.labels) {
          return {
            ok: false,
            error:
              body.message ??
              body.error ??
              "Não foi possível renomear o plano.",
          };
        }
        setPackageLabels(body.labels);
        return { ok: true };
      } catch {
        return { ok: false, error: "Não foi possível renomear o plano." };
      }
    },
    [],
  );
}

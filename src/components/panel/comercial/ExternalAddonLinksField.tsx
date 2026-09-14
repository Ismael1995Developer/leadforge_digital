"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  ExternalAddonLinkDTO,
  ExternalAddonLinkInput,
  ExternalAddonOptionDTO,
} from "@/lib/external-addons/types";

export interface ExternalAddonLinkValue extends ExternalAddonLinkInput {
  commercialName?: string;
  featureKey?: string;
  active?: boolean;
}

const inputClass =
  "rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none";

export function ExternalAddonLinksField({
  value,
  onChange,
}: {
  value: ExternalAddonLinkValue[];
  onChange: (next: ExternalAddonLinkValue[]) => void;
}) {
  const [options, setOptions] = useState<ExternalAddonOptionDTO[]>([]);

  useEffect(() => {
    fetch("/api/painel/external-addons/options")
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => setOptions(json?.addons ?? []))
      .catch(() => {});
  }, []);

  const displayed = useMemo(() => {
    const currentById = new Map(
      value.map((link) => [link.externalAddonId, link]),
    );
    const active = options.map((option) => ({
      ...option,
      commercialName: option.commercialName,
    }));
    for (const link of value) {
      if (!active.some((option) => option.id === link.externalAddonId)) {
        active.push({
          id: link.externalAddonId,
          commercialName:
            link.commercialName ?? link.featureKey ?? "Recurso inativo",
          featureKey: link.featureKey ?? "",
          active: link.active ?? false,
          salePrice: 0,
          saleBillingPeriod: "MONTHLY",
        });
      }
    }
    return active.map((option) => ({
      option,
      link: currentById.get(option.id),
    }));
  }, [options, value]);

  const toggle = (option: ExternalAddonOptionDTO, checked: boolean) => {
    if (!checked) {
      onChange(value.filter((link) => link.externalAddonId !== option.id));
      return;
    }
    onChange([
      ...value,
      {
        externalAddonId: option.id,
        saleMode: "OPTIONAL",
        quantity: 1,
        commercialName: option.commercialName,
        featureKey: option.featureKey,
        active: option.active,
      },
    ]);
  };

  const update = (id: string, patch: Partial<ExternalAddonLinkValue>) =>
    onChange(
      value.map((link) =>
        link.externalAddonId === id ? { ...link, ...patch } : link,
      ),
    );

  return (
    <div className="space-y-2">
      <div>
        <p className="text-xs font-semibold text-white">
          Recursos / Add-ons externos
        </p>
        <p className="text-[11px] text-navy-100/40">
          “Incluído” agrega o custo à precificação. “Opcional” fica disponível
          como linha separada na proposta.
        </p>
      </div>
      {displayed.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/10 p-3 text-[11px] text-navy-100/35">
          Cadastre recursos em Configurações → Precificação → Custos externos.
        </p>
      ) : (
        displayed.map(({ option, link }) => (
          <div
            key={option.id}
            className="grid items-center gap-2 rounded-lg border border-white/10 bg-navy-950/35 p-2 sm:grid-cols-[minmax(220px,1fr)_130px_90px]"
          >
            <label className="flex items-center gap-2 text-xs text-navy-100/70">
              <input
                type="checkbox"
                checked={Boolean(link)}
                disabled={!option.active && !link}
                onChange={(event) => toggle(option, event.target.checked)}
              />
              <span>
                {option.commercialName}
                {!option.active && " (inativo)"}
              </span>
            </label>
            <select
              aria-label={`Comercialização de ${option.commercialName}`}
              className={inputClass}
              disabled={!link}
              value={link?.saleMode ?? "OPTIONAL"}
              onChange={(event) =>
                update(option.id, {
                  saleMode: event.target.value as "INCLUDED" | "OPTIONAL",
                })
              }
            >
              <option value="INCLUDED" className="bg-navy-950">
                Incluído
              </option>
              <option value="OPTIONAL" className="bg-navy-950">
                Opcional
              </option>
            </select>
            <input
              aria-label={`Quantidade de ${option.commercialName}`}
              title="Quantidade ou fração de custo alocada"
              type="number"
              min="0.01"
              step="0.01"
              className={inputClass}
              disabled={!link}
              value={link?.quantity ?? 1}
              onChange={(event) =>
                update(option.id, {
                  quantity: Math.max(0.01, Number(event.target.value) || 1),
                })
              }
            />
          </div>
        ))
      )}
    </div>
  );
}

export function fromExternalAddonLinkDTO(
  link: ExternalAddonLinkDTO,
): ExternalAddonLinkValue {
  return { ...link };
}

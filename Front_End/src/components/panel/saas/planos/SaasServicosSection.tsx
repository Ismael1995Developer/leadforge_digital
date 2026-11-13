"use client";

import { useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { slugKey } from "./SaasExtrasSection";
import { PACKAGE_CODES, type DraftServices, type ServiceDraft } from "./patch";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const toMasked = (cents: number | null) =>
  cents === null ? "" : formatCurrencyValue(cents / 100);
const toCents = (masked: string): number | null =>
  masked.trim() === "" ? null : Math.round(currencyToNumber(masked) * 100);

/**
 * Serviços de cobrança única (Feature-029.4): implantação assistida,
 * treinamento… O cliente paga à vista (Pix ou cartão). Como os extras, nada é
 * publicado aqui: entra no mesmo "Revisar alterações" e gera uma versão nova.
 */
export function SaasServicosSection({
  services,
  onChange,
}: {
  services: DraftServices;
  onChange: (next: DraftServices) => void;
}) {
  const labels = usePackageLabels();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const patchService = (key: string, change: Partial<ServiceDraft>) =>
    onChange({ ...services, [key]: { ...services[key]!, ...change } });

  function add() {
    const label = name.trim();
    const key = slugKey(label);
    if (key.length < 2 || label.length < 2) {
      setError("Dê um nome com pelo menos 2 letras ou números.");
      return;
    }
    if (services[key]) {
      setError("Já existe um serviço com esse nome.");
      return;
    }
    setError(null);
    setName("");
    onChange({
      ...services,
      [key]: { label, amountCents: null, packages: [...PACKAGE_CODES] },
    });
  }

  const keys = Object.keys(services);

  return (
    <section aria-labelledby="servicos-titulo" className="space-y-3">
      <div>
        <h2 id="servicos-titulo" className="text-base font-semibold">
          Serviços (pagamento único)
        </h2>
        <p className="text-sm text-navy-100/70">
          Implantação, treinamento e outros serviços pagos uma vez, à vista, por
          Pix ou cartão.
        </p>
      </div>

      {keys.length === 0 ? (
        <p className="text-sm text-navy-100/60">Nenhum serviço nesta versão.</p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {keys.map((key) => {
          const service = services[key]!;
          return (
            <Card key={key} className="border-white/10 bg-white/5">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-semibold">
                    {service.label}
                  </h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remover o serviço ${service.label}`}
                    onClick={() => {
                      const next = { ...services };
                      delete next[key];
                      onChange(next);
                    }}
                  >
                    Remover
                  </Button>
                </div>
                <div>
                  <label
                    htmlFor={`${key}-valor`}
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Valor à vista
                  </label>
                  <CurrencyInput
                    id={`${key}-valor`}
                    value={toMasked(service.amountCents)}
                    onChange={(v) =>
                      patchService(key, { amountCents: toCents(v) })
                    }
                  />
                </div>
                <fieldset className="flex flex-wrap gap-4 text-sm">
                  <legend className="mb-1 text-xs text-navy-100/60">
                    Planos que podem contratar
                  </legend>
                  {PACKAGE_CODES.map((code) => (
                    <label key={code} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-orange-400"
                        checked={service.packages.includes(code)}
                        onChange={(e) =>
                          patchService(key, {
                            packages: e.target.checked
                              ? [...service.packages, code]
                              : service.packages.filter((c) => c !== code),
                          })
                        }
                      />
                      {labels[code]}
                    </label>
                  ))}
                </fieldset>
                {service.amountCents === null ? (
                  <p className="text-xs text-amber-200">
                    Sem valor o serviço não é publicado.
                  </p>
                ) : null}
                {service.packages.length === 0 ? (
                  <p role="alert" className="text-xs text-red-300">
                    Escolha ao menos um plano.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem] flex-1">
          <label
            htmlFor="servico-nome"
            className="mb-1 block text-xs text-navy-100/60"
          >
            Novo serviço
          </label>
          <input
            id="servico-nome"
            className={fieldCls}
            value={name}
            maxLength={60}
            placeholder="Ex.: Implantação assistida"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="button" variant="outline" onClick={add}>
          Adicionar serviço
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}

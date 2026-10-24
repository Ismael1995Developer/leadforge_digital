"use client";

/**
 * Campo de localização da Prospecção > Google Maps: Estado (27 UFs fixas) +
 * Cidade (autocompletar via municípios do IBGE, buscados só depois do
 * estado escolhido). Alterna pra texto livre — "Digitar localização
 * manualmente" — pra busca fora do Brasil ou região especial, preservando o
 * comportamento de sempre do formulário (cidade como texto livre).
 *
 * O modo manual é controlado pelo componente PAI (`manual`/`onManualChange`)
 * em vez de estado interno — o formulário precisa posicionar o link de
 * alternância na linha inferior, junto do checkbox de e-mails, não solto no
 * meio da grade de Estado/Cidade. `LocationManualToggle` é o link em si,
 * exportado à parte pra quem renderiza o formulário decidir onde colocá-lo.
 */

import { useCallback, useEffect, useId, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import {
  BR_STATES,
  fetchMunicipiosByUF,
  type Municipio,
} from "@backend/lib/prospect/scrape/br-locations";

const selectCls =
  "flex h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

export interface LocationValue {
  city: string;
  /** null = modo manual (texto livre) ou nenhum estado escolhido ainda. */
  state: string | null;
}

/** Link que alterna entre seletor Estado/Cidade e texto livre — renderizado
 *  pelo formulário na linha inferior, ao lado do checkbox de e-mails. */
export function LocationManualToggle({
  manual,
  onToggle,
  disabled,
}: {
  manual: boolean;
  onToggle: (manual: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onToggle(!manual)}
      className="text-xs text-navy-100/50 hover:text-orange-400 hover:underline disabled:pointer-events-none disabled:opacity-50"
    >
      {manual
        ? "Usar seletor de Estado/Cidade"
        : "Digitar localização manualmente (fora do Brasil ou região especial)"}
    </button>
  );
}

export function LocationField({
  value,
  onChange,
  manual,
  disabled,
}: {
  value: LocationValue;
  onChange: (value: LocationValue) => void;
  manual: boolean;
  disabled?: boolean;
}) {
  const [municipios, setMunicipios] = useState<Municipio[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const datalistId = useId();

  const uf = value.state ?? "";

  const load = useCallback((targetUf: string) => {
    setLoading(true);
    setError(false);
    fetchMunicipiosByUF(targetUf)
      .then((list) => setMunicipios(list))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (manual || !uf) return;
    load(uf);
    // Só ao TROCAR de estado — não a cada re-render do formulário.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uf, manual]);

  if (manual) {
    return (
      <div>
        <Label htmlFor="localizacao-manual">Localização</Label>
        <Input
          id="localizacao-manual"
          placeholder="ex.: Miami, FL ou Lisboa, Portugal"
          value={value.city}
          disabled={disabled}
          onChange={(e) => onChange({ city: e.target.value, state: null })}
          maxLength={120}
        />
      </div>
    );
  }

  return (
    <>
      <div>
        <Label htmlFor="estado">Estado</Label>
        <select
          id="estado"
          className={selectCls}
          value={uf}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value;
            setMunicipios([]);
            setError(false);
            onChange({ city: "", state: next || null });
          }}
        >
          <option value="">Selecione…</option>
          {BR_STATES.map((s) => (
            <option key={s.uf} value={s.uf}>
              {s.name} ({s.uf})
            </option>
          ))}
        </select>
      </div>

      <div>
        <Label htmlFor="cidade">Cidade</Label>
        <Input
          id="cidade"
          list={uf ? datalistId : undefined}
          disabled={disabled || !uf}
          value={value.city}
          onChange={(e) => onChange({ city: e.target.value, state: uf })}
          placeholder={
            uf ? "Digite pra buscar…" : "Selecione um estado primeiro"
          }
          maxLength={120}
        />
        <datalist id={datalistId}>
          {municipios.map((m) => (
            <option key={m.id} value={m.nome} />
          ))}
        </datalist>
        {loading && (
          <p className="mt-1 flex items-center gap-1 text-xs text-navy-100/50">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            Carregando municípios do IBGE…
          </p>
        )}
        {error && !loading && (
          <p className="mt-1 flex items-center gap-2 text-xs text-red-300">
            <span>Não foi possível carregar os municípios do IBGE.</span>
            <button
              type="button"
              onClick={() => load(uf)}
              className="inline-flex items-center gap-1 text-orange-400 hover:underline"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Tentar novamente
            </button>
          </p>
        )}
      </div>
    </>
  );
}

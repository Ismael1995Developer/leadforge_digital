"use client";

/**
 * Convênio nas telas do cliente (Feature-078): os campos que cada convênio
 * exige, a adesão no checkout e o aviso da situação. Usado pelo teste grátis,
 * pelo checkout do LegisPro e por `/conta/plano`. A tela não decide nada: o
 * servidor diz o que pedir, confere os dados e calcula o desconto. OAB e CPF
 * não vão para URL nem armazenamento do navegador.
 */

import { useEffect, useState } from "react";

import { BR_STATES } from "@backend/lib/prospect/scrape/br-locations";
import type {
  AgreementOffer,
  OrganizationAgreementView,
} from "@backend/lib/saas-agreements/join";
import type { AgreementRequirements } from "@backend/lib/saas-agreements/rules";
import { maskCpfCnpj } from "@backend/lib/shared/masks";
import { post } from "@frontend/components/flow/billing-client";

export interface ConvenioDados {
  nome: string;
  oab: string;
  uf: string;
  cpf: string;
}
export const EMPTY_CONVENIO: ConvenioDados = {
  nome: "",
  oab: "",
  uf: "",
  cpf: "",
};

const digits = (v: string) => v.replace(/\D/g, "");
const inputCls =
  "min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const labelCls = "mb-1 block text-xs font-medium text-zinc-600";

/** UF única aceita já vem escolhida; várias = a pessoa escolhe. */
const ufOf = (r: AgreementRequirements, d: ConvenioDados) =>
  r.oabUfs?.length === 1 ? r.oabUfs[0]! : d.uf;

const asksName = (r: AgreementRequirements) => r.oabUfs !== null || r.cpf;

/** Só libera o botão; quem valida é o servidor. */
export function convenioCompleto(
  r: AgreementRequirements,
  d: ConvenioDados,
): boolean {
  if (asksName(r) && d.nome.trim().length < 5) return false;
  if (r.oabUfs && (!d.oab.trim() || !ufOf(r, d))) return false;
  if (r.cpf && digits(d.cpf).length !== 11) return false;
  return true;
}

/** Corpo da adesão: só os campos que o convênio pede. */
export function convenioPayload(
  code: string,
  r: AgreementRequirements,
  d: ConvenioDados,
): Record<string, string> {
  return {
    codigo: code,
    ...(asksName(r) ? { nome: d.nome.trim() } : {}),
    ...(r.oabUfs ? { oab: d.oab.trim(), uf: ufOf(r, d) } : {}),
    ...(r.cpf ? { cpf: digits(d.cpf) } : {}),
  };
}

export function ConvenioCampos({
  idPrefix,
  requirements: r,
  value,
  onChange,
}: {
  idPrefix: string;
  requirements: AgreementRequirements;
  value: ConvenioDados;
  onChange: (value: ConvenioDados) => void;
}) {
  const set = (patch: Partial<ConvenioDados>) =>
    onChange({ ...value, ...patch });
  if (!asksName(r)) return null;
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${idPrefix}-nome`} className={labelCls}>
          {r.oabUfs
            ? "Nome completo, como está na OAB"
            : "Nome completo, como está no convênio"}
        </label>
        <input
          id={`${idPrefix}-nome`}
          className={inputCls}
          autoComplete="name"
          maxLength={160}
          value={value.nome}
          onChange={(e) => set({ nome: e.target.value })}
        />
      </div>
      {r.oabUfs ? (
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label htmlFor={`${idPrefix}-oab`} className={labelCls}>
              Número da OAB
            </label>
            <input
              id={`${idPrefix}-oab`}
              className={inputCls}
              autoComplete="off"
              maxLength={20}
              value={value.oab}
              onChange={(e) => set({ oab: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor={`${idPrefix}-uf`} className={labelCls}>
              Estado
            </label>
            <select
              id={`${idPrefix}-uf`}
              className={inputCls}
              value={ufOf(r, value)}
              disabled={r.oabUfs.length === 1}
              onChange={(e) => set({ uf: e.target.value })}
            >
              <option value="">UF</option>
              {BR_STATES.filter((s) => r.oabUfs!.includes(s.uf)).map((s) => (
                <option key={s.uf} value={s.uf}>
                  {s.uf}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}
      {r.cpf ? (
        <div>
          <label htmlFor={`${idPrefix}-cpf`} className={labelCls}>
            CPF
          </label>
          <input
            id={`${idPrefix}-cpf`}
            className={inputCls}
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={value.cpf}
            onChange={(e) =>
              set({ cpf: maskCpfCnpj(digits(e.target.value).slice(0, 11)) })
            }
          />
        </div>
      ) : null}
      <p className="text-xs text-zinc-500">
        Usamos estes dados só para conferir o convênio.
        {r.oabUfs || r.cpf
          ? ` ${[r.oabUfs ? "O número da OAB" : null, r.cpf ? "o CPF" : null]
              .filter(Boolean)
              .join(" e ")} do convênio fica guardado só como código cifrado.`
          : ""}
      </p>
    </div>
  );
}

/** Adesão no checkout: só o desconto; os dias grátis são do teste. */
export function ConvenioCheckout({
  code,
  onJoined,
  onCancel,
}: {
  code: string;
  onJoined: () => void;
  onCancel: () => void;
}) {
  const [offer, setOffer] = useState<AgreementOffer | null>(null);
  const [dados, setDados] = useState<ConvenioDados>(EMPTY_CONVENIO);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/saas/assinaturas/convenio?codigo=${encodeURIComponent(code)}`)
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as {
          convenio?: AgreementOffer;
          error?: string;
        } | null;
        if (!live) return;
        if (!res.ok || !body?.convenio) {
          setError(body?.error ?? "Não foi possível abrir o convênio agora.");
        } else if (body.convenio.unavailable) {
          setError(body.convenio.unavailable);
        } else {
          setOffer(body.convenio);
        }
      })
      .catch(() => {
        if (live) setError("Não foi possível abrir o convênio agora.");
      });
    return () => {
      live = false;
    };
  }, [code]);

  async function join() {
    if (!offer || busy) return;
    setBusy(true);
    setError(null);
    const res = await post<{ error?: string }>(
      "/api/saas/assinaturas/convenio",
      convenioPayload(offer.code, offer.requirements, dados),
    );
    setBusy(false);
    if (res.ok) onJoined();
    else setError(res.data?.error ?? "Não foi possível usar o convênio agora.");
  }

  return (
    <section
      aria-label={`Convênio ${offer?.partnerName ?? code}`}
      className="space-y-3 rounded-lg border border-sky-200 bg-sky-50/60 p-3"
    >
      <p className="text-sm font-medium text-zinc-900">
        Convênio {offer?.partnerName ?? code}
        {offer?.discount ? `: ${offer.discount}` : ""}
      </p>
      {offer ? (
        <>
          {offer.needsApproval ? (
            <p className="text-sm text-zinc-700">
              Conferimos os seus dados antes de liberar o desconto.
            </p>
          ) : null}
          <ConvenioCampos
            idPrefix="checkout-convenio"
            requirements={offer.requirements}
            value={dados}
            onChange={setDados}
          />
        </>
      ) : error ? null : (
        <p className="text-sm text-zinc-600">Abrindo o convênio…</p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {offer ? (
          <button
            type="button"
            disabled={busy || !convenioCompleto(offer.requirements, dados)}
            onClick={() => void join()}
            className="min-h-11 rounded-lg bg-navy-600 px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Conferindo…" : "Usar o convênio"}
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="min-h-11 rounded-lg border border-zinc-300 bg-white px-4 text-sm text-zinc-800"
        >
          Seguir sem o convênio
        </button>
      </div>
    </section>
  );
}

/** Situação do convênio da organização, ao lado da cotação. */
export function ConvenioAviso({
  agreement: a,
  cycle,
}: {
  agreement: OrganizationAgreementView | null | undefined;
  cycle: "monthly" | "yearly";
}) {
  if (!a?.discount) return null;
  const text =
    a.state === "pending"
      ? `O convênio ${a.partnerName} (${a.discount}) está em análise. Se você assinar agora, esta cobrança sai sem o desconto e ele começa na próxima cobrança depois da aprovação.${
          cycle === "yearly"
            ? " No plano anual, a próxima cobrança é só daqui a um ano: recomendamos esperar a aprovação ou começar pelo mensal."
            : ""
        }`
      : a.state === "off"
        ? `O desconto do convênio ${a.partnerName} está desativado para a sua conta.`
        : a.state === "ended"
          ? `O convênio ${a.partnerName} foi encerrado e não dá mais desconto.`
          : null;
  if (!text) return null;
  return (
    <p
      role="status"
      className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900"
    >
      {text}
    </p>
  );
}

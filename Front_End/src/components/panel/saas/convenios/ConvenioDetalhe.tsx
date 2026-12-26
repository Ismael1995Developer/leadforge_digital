"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { QrImage } from "@frontend/components/panel/shared/QrImage";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import type {
  AdminAgreementDetail,
  AdminAgreementDTO,
} from "@backend/lib/saas-agreements/admin";
import {
  CATEGORY_LABEL,
  COVERAGE_LABEL,
  FIELD_LABEL,
  STATUS_LABEL,
  type AgreementStatus,
} from "@backend/lib/saas-agreements/profile";
import { maskCnpj } from "@backend/lib/shared/masks";
import { formatSaoPaulo } from "../dates";
import { ADESOES_EVENT, CONVENIOS_URL, sendFile, trialWarning } from "./api";
import { ConvenioAcoes, ConvenioStatus } from "./ConvenioAcoes";
import { ConvenioFormModal } from "./ConvenioFormModal";
import { ConvenioResultados } from "./ConvenioResultados";
import { SaasAdesoesSection } from "./SaasAdesoesSection";
import { describeRules, joinPath } from "./convenio-form";

const card = "border-white/10 bg-white/5";

function FileField({
  id,
  label,
  accept,
  busy,
  onPick,
}: {
  id: string;
  label: string;
  accept: string;
  busy: boolean;
  onPick: (file: File) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-navy-100/60">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={busy}
        className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-sm file:text-white"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onPick(file);
        }}
      />
    </div>
  );
}

function Dados({ row }: { row: AdminAgreementDTO }) {
  const p = row.profile;
  const items: [string, React.ReactNode][] = [
    ["Categoria", p.category ? CATEGORY_LABEL[p.category] : null],
    ["Abrangência", p.coverage ? COVERAGE_LABEL[p.coverage] : null],
    ["CNPJ", p.cnpj ? maskCnpj(p.cnpj) : null],
    [
      "Site",
      p.website ? (
        <a
          href={p.website}
          target="_blank"
          rel="noreferrer noopener"
          className="break-all underline"
        >
          {p.website}
        </a>
      ) : null,
    ],
    ["Responsável", p.contactName],
    ["E-mail", p.contactEmail],
    ["Telefone", p.contactPhone],
    ["Início", row.validFrom ? formatSaoPaulo(row.validFrom) : null],
    ["Vencimento", row.validUntil ? formatSaoPaulo(row.validUntil) : null],
  ];
  return (
    <>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-navy-100/60">{label}</dt>
            <dd className="break-words">{value ?? "Não informado"}</dd>
          </div>
        ))}
      </dl>
      {p.internalNotes ? (
        <div className="text-sm">
          <p className="text-xs text-navy-100/60">Observações internas</p>
          <p className="whitespace-pre-wrap break-words">{p.internalNotes}</p>
        </div>
      ) : null}
    </>
  );
}

/** Página de um convênio (Feature-079): dados, link, números e histórico. */
export function ConvenioDetalhe({ id }: { id: string }) {
  const packageLabels = usePackageLabels() as Record<string, string>;
  const url = `${CONVENIOS_URL}/${id}`;
  const [data, setData] = useState<AdminAgreementDetail | null>(null);
  const [failed, setFailed] = useState<"missing" | "error" | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(null);
    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (res.status === 404) return setFailed("missing");
        if (!res.ok) throw new Error("api");
        setData((await res.json()) as AdminAgreementDetail);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed("error");
      });
    return () => controller.abort();
  }, [url, reload]);
  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    window.addEventListener(ADESOES_EVENT, again);
    return () => window.removeEventListener(ADESOES_EVENT, again);
  }, []);

  const finish = (text: string) => {
    setEditing(false);
    setMessage(null);
    setDone(text);
    // Recarrega esta página e os resultados.
    window.dispatchEvent(new Event(ADESOES_EVENT));
  };
  const fail = (text: string) => {
    setDone(null);
    setMessage(text);
  };

  async function upload(kind: "logo" | "termo", file: File) {
    setBusy(true);
    const res = await sendFile(`${url}/${kind}`, file);
    setBusy(false);
    if ("error" in res) fail(res.error);
    else finish(kind === "logo" ? "Logotipo atualizado." : "Termo atualizado.");
  }

  const back = (
    <Link
      href="/dashboard/saas/crescimento/convenios"
      className="text-sm underline"
    >
      Voltar para os convênios
    </Link>
  );
  if (failed) {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-sm text-orange-200">
          {failed === "missing"
            ? "Convênio não encontrado."
            : "Não foi possível carregar o convênio."}
        </p>
        {failed === "error" ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        ) : null}
        <p>{back}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div aria-busy="true" aria-live="polite">
        <Skeleton className="h-40 w-full bg-white/10" />
        <span className="sr-only">Carregando o convênio</span>
      </div>
    );
  }

  const row = data.item;
  const days = row.rules.find((r) => r.type === "trial")?.days;
  const warning =
    days && row.displayStatus === "ACTIVE"
      ? trialWarning(data.trial, days)
      : null;
  const link = `${origin}${joinPath(row)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setMessage(null);
      setDone("Link copiado.");
    } catch {
      fail("Não foi possível copiar. Selecione o link e copie.");
    }
  }

  return (
    <div className="space-y-10">
      <section aria-labelledby="cd-titulo" className="space-y-4">
        {back}
        <div className="flex flex-wrap items-center gap-4">
          {row.hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${url}/logo?v=${reload}`}
              alt={`Logotipo de ${row.partnerName}`}
              className="h-16 w-16 rounded-lg bg-white object-contain p-1"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 id="cd-titulo" className="text-lg font-semibold">
              {row.partnerName}{" "}
              <span className="font-mono text-sm text-navy-100/70">
                {row.code}
              </span>
            </h2>
            <ConvenioStatus status={row.displayStatus} />
          </div>
          <div className="flex flex-wrap gap-2">
            <ConvenioAcoes
              row={row}
              onEdit={() => {
                setDone(null);
                setEditing(true);
              }}
              onDone={finish}
              onError={fail}
            />
          </div>
        </div>
        {done ? (
          <p role="status" className="text-sm text-emerald-300">
            {done}
          </p>
        ) : null}
        {message ? (
          <p role="alert" className="text-sm text-orange-200">
            {message}
          </p>
        ) : null}
        {row.displayStatus === "EXPIRED" ? (
          <p role="status" className="text-sm text-amber-200">
            Vencido: ninguém novo adere. Quem já aderiu mantém o desconto até
            você encerrar o convênio.
          </p>
        ) : null}
        {warning ? (
          <p role="status" className="text-sm text-amber-200">
            {warning}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className={card}>
            <CardContent className="space-y-4 p-4">
              <h3 className="font-medium">Dados da instituição</h3>
              <Dados row={row} />
              {row.documentName ? (
                <p className="text-sm">
                  Termo:{" "}
                  <a
                    href={`${url}/termo`}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all underline"
                  >
                    {row.documentName}
                  </a>
                </p>
              ) : null}
              {row.status !== "ENDED" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <FileField
                    id="cd-logo"
                    label="Logotipo (PNG, JPG ou WebP, até 2 MB)"
                    accept="image/png,image/jpeg,image/webp"
                    busy={busy}
                    onPick={(f) => void upload("logo", f)}
                  />
                  <FileField
                    id="cd-termo"
                    label="Termo do convênio (PDF, até 10 MB)"
                    accept="application/pdf"
                    busy={busy}
                    onPick={(f) => void upload("termo", f)}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>
          <Card className={card}>
            <CardContent className="space-y-4 p-4">
              <h3 className="font-medium">Benefícios e adesão</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {describeRules(row, packageLabels).map((text) => (
                  <li key={text}>{text}</li>
                ))}
                {row.usageLimit !== null ? (
                  <li>Limite de {row.usageLimit} adesões</li>
                ) : null}
              </ul>
              {row.displayStatus === "ACTIVE" && origin ? (
                <div className="space-y-3">
                  <p className="break-all rounded-lg bg-white/5 p-2 font-mono text-xs">
                    {link}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void copy()}
                  >
                    Copiar link
                  </Button>
                  {days ? null : (
                    <p className="text-xs text-navy-100/60">
                      O link abre em um plano; em outro plano, o cliente digita
                      o código no campo de cupom.
                    </p>
                  )}
                  <QrImage
                    value={link}
                    size={168}
                    alt={`QR Code de adesão ao convênio ${row.partnerName}`}
                    downloadName={`convenio-${row.code}.png`}
                  />
                </div>
              ) : (
                <p className="text-sm text-navy-100/70">
                  O link e o QR Code aparecem quando o convênio está ativo.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      <ConvenioResultados convenioId={id} />
      <SaasAdesoesSection convenioId={id} />

      <section aria-labelledby="cd-historico" className="space-y-3">
        <h2 id="cd-historico" className="text-base font-semibold">
          Histórico de alterações
        </h2>
        {data.history.length === 0 ? (
          <p className="text-sm text-navy-100/70">Nenhum registro ainda.</p>
        ) : (
          <ul className="divide-y divide-white/10 rounded-lg border border-white/10 text-sm">
            {data.history.map((h) => (
              <li key={h.id} className="px-3 py-2">
                <p>
                  {h.action === "created"
                    ? "Convênio criado"
                    : h.fields.length > 0
                      ? `Alterado: ${h.fields.map((f) => FIELD_LABEL[f] ?? f).join(", ")}`
                      : "Salvo sem mudanças"}
                  {h.fields.includes("status") && h.status
                    ? ` (${STATUS_LABEL[h.status as AgreementStatus] ?? h.status})`
                    : ""}
                </p>
                <p className="text-xs text-navy-100/60">
                  {formatSaoPaulo(h.at)}
                  {h.actorName ? ` · ${h.actorName}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing ? (
        <ConvenioFormModal
          row={row}
          trial={data.trial}
          onClose={() => setEditing(false)}
          onSaved={finish}
        />
      ) : null}
    </div>
  );
}

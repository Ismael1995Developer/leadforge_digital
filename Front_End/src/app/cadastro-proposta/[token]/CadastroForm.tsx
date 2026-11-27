"use client";

import { useState, type FormEvent } from "react";

type Prefill = { name: string; email: string; whatsapp: string };

const field =
  "mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-700";

export function CadastroForm({
  token,
  prefill,
}: {
  token: string;
  prefill: Prefill;
}) {
  const [personType, setPersonType] = useState<"PF" | "PJ">("PF");
  const [companyName, setCompanyName] = useState(prefill.name);
  const [contactName, setContactName] = useState("");
  const [cpfCnpj, setCpfCnpj] = useState("");
  const [email, setEmail] = useState(prefill.email);
  const [whatsapp, setWhatsapp] = useState(prefill.whatsapp);
  const [zipCode, setZipCode] = useState("");
  const [streetName, setStreetName] = useState("");
  const [streetNumber, setStreetNumber] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [sending, setSending] = useState(false);

  async function buscarCep(value: string) {
    const digits = value.replace(/\D/g, "");
    setZipCode(value);
    if (digits.length !== 8) return;
    const res = await fetch(`/api/public/cep/${digits}`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      status?: string;
      address?: {
        address?: string;
        neighborhood?: string;
        city?: string;
        state?: string;
      };
    };
    if (data.status !== "ok" || !data.address) return;
    setStreetName(data.address.address ?? "");
    setNeighborhood(data.address.neighborhood ?? "");
    setCity(data.address.city ?? "");
    setState(data.address.state ?? "");
  }

  async function enviar(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError("");
    try {
      const res = await fetch(`/api/public/propostas/cadastro/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personType,
          companyName,
          contactName: personType === "PJ" ? contactName : undefined,
          cpfCnpj,
          email,
          whatsapp,
          zipCode,
          streetName,
          streetNumber,
          neighborhood,
          city,
          state,
          acceptedTerms,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Não foi possível concluir o cadastro.");
        return;
      }
      setDone(true);
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
        <h2 className="text-xl font-bold text-slate-900">Cadastro concluído</h2>
        <p className="mt-2 text-sm text-slate-600">
          Seus dados foram recebidos. O comercial segue com o contrato e o
          início do serviço.
        </p>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={enviar}>
      <fieldset>
        <legend className="text-sm font-medium text-slate-700">
          Tipo de pessoa
        </legend>
        <div className="mt-2 flex gap-2">
          {(["PF", "PJ"] as const).map((tipo) => (
            <button
              key={tipo}
              type="button"
              className={`rounded-full px-4 py-2 text-sm ${
                personType === tipo
                  ? "bg-[#031a38] text-white"
                  : "bg-slate-100 text-slate-700"
              }`}
              onClick={() => setPersonType(tipo)}
            >
              {tipo === "PF" ? "Pessoa física" : "Pessoa jurídica"}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="block text-sm font-medium text-slate-700">
        {personType === "PJ" ? "Razão social" : "Nome completo"}
        <input
          className={field}
          required
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
        />
      </label>
      {personType === "PJ" ? (
        <label className="block text-sm font-medium text-slate-700">
          Responsável
          <input
            className={field}
            required
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </label>
      ) : null}
      <label className="block text-sm font-medium text-slate-700">
        {personType === "PJ" ? "CNPJ" : "CPF"}
        <input
          className={field}
          required
          inputMode="numeric"
          autoComplete="off"
          value={cpfCnpj}
          onChange={(e) => setCpfCnpj(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        E-mail
        <input
          className={field}
          required
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        WhatsApp
        <input
          className={field}
          required
          inputMode="tel"
          autoComplete="tel"
          value={whatsapp}
          onChange={(e) => setWhatsapp(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        CEP
        <input
          className={field}
          required
          inputMode="numeric"
          autoComplete="postal-code"
          value={zipCode}
          onChange={(e) => void buscarCep(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        Rua
        <input
          className={field}
          required
          value={streetName}
          onChange={(e) => setStreetName(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        Número
        <input
          className={field}
          required
          value={streetNumber}
          onChange={(e) => setStreetNumber(e.target.value)}
        />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        Bairro
        <input
          className={field}
          required
          value={neighborhood}
          onChange={(e) => setNeighborhood(e.target.value)}
        />
      </label>
      <div className="grid grid-cols-3 gap-3">
        <label className="col-span-2 block text-sm font-medium text-slate-700">
          Cidade
          <input
            className={field}
            required
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          UF
          <input
            className={field}
            required
            maxLength={2}
            value={state}
            onChange={(e) => setState(e.target.value.toUpperCase())}
          />
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          className="mt-1"
          checked={acceptedTerms}
          onChange={(e) => setAcceptedTerms(e.target.checked)}
          required
        />
        Aceito os termos para seguir com a contratação.
      </label>
      {error ? (
        <p
          className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={sending || !acceptedTerms}
        className="w-full rounded-xl bg-[#031a38] px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
      >
        {sending ? "Enviando..." : "Concluir cadastro"}
      </button>
    </form>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Loader2,
  Send,
  RotateCcw,
  Trash2,
  ShieldCheck,
  Info,
} from "lucide-react";
import {
  AddressFieldset,
  type AddressValues,
} from "@frontend/components/panel/forms/AddressFieldset";
import { PRIORITIES, PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { Priority } from "@backend/lib/tarefas/types";
import type { TicketFormConfig } from "@backend/lib/tickets/form-config";
import { clearDraft, loadDraft, saveDraft } from "@backend/lib/tickets/draft";
import {
  ACCEPT_ATTRIBUTE,
  MAX_ATTACHMENTS_PER_TICKET,
  formatBytes,
  rejectAttachmentSet,
} from "@backend/lib/tickets/attachments";

/** "Você consegue continuar trabalhando?" — os três graus, do pior ao melhor. */
type WorkImpact = "BLOCKED" | "LIMITED" | "CAN_WAIT";
const WORK_IMPACTS: { value: WorkImpact; label: string; hint: string }[] = [
  {
    value: "BLOCKED",
    label: "Não, estou parado",
    hint: "Não consigo trabalhar",
  },
  {
    value: "LIMITED",
    label: "Sim, com limitações",
    hint: "Dá para seguir, mas atrapalha",
  },
  { value: "CAN_WAIT", label: "Sim, posso aguardar", hint: "Sem urgência" },
];
import { TurnstileWidget } from "@frontend/components/TurnstileWidget";
import { PortalProjectSelect, projectRefToSend } from "./PortalProjectSelect";
import { maskPhone } from "@backend/lib/shared/masks";

/** Classes Tailwind LITERAIS por accent (JIT-safe). */
const ACCENT: Record<
  TicketFormConfig["brand"]["accent"],
  {
    grad: string;
    ring: string;
    btn: string;
    sel: string;
    text: string;
    check: string;
  }
> = {
  emerald: {
    grad: "from-emerald-500 to-emerald-400",
    ring: "focus:border-emerald-400/60 focus:ring-emerald-400/40",
    btn: "bg-emerald-500 hover:bg-emerald-400 text-navy-950",
    sel: "border-emerald-400/70 bg-emerald-400/10",
    text: "text-emerald-300",
    check: "accent-emerald-500",
  },
  orange: {
    grad: "from-orange-500 to-orange-400",
    ring: "focus:border-orange-400/60 focus:ring-orange-400/40",
    btn: "bg-orange-500 hover:bg-orange-400 text-navy-950",
    sel: "border-orange-400/70 bg-orange-400/10",
    text: "text-orange-300",
    check: "accent-orange-500",
  },
  cyan: {
    grad: "from-cyan-500 to-cyan-400",
    ring: "focus:border-cyan-400/60 focus:ring-cyan-400/40",
    btn: "bg-cyan-500 hover:bg-cyan-400 text-navy-950",
    sel: "border-cyan-400/70 bg-cyan-400/10",
    text: "text-cyan-300",
    check: "accent-cyan-500",
  },
};

const LS_KEY = "lf_ticket_requester_v1";
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

interface SavedRequester {
  savedAt: number;
  name: string;
  email: string;
  phone: string;
  address: AddressValues;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function TicketForm({
  space,
  config,
}: {
  space: string;
  config: TicketFormConfig;
}) {
  const a = ACCENT[config.brand.accent];

  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [subject, setSubject] = useState("");
  // Referência opaca do projeto escolhido (ou vazio / "Não sei").
  const [projectRef, setProjectRef] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [workImpact, setWorkImpact] = useState<WorkImpact | "">("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  /** Rascunho recuperado ao abrir — some assim que a pessoa continua. */
  const [draftRestored, setDraftRestored] = useState(false);
  const [desiredDate, setDesiredDate] = useState("");
  const [address, setAddress] = useState<AddressValues>({});
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot

  const [prefilled, setPrefilled] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneCode, setDoneCode] = useState<string | null>(null);

  // Recupera o rascunho UMA vez, ao montar. Anexo não volta: `File` não
  // serializa e os bytes estourariam a cota do navegador (ver draft.ts).
  useEffect(() => {
    const d = loadDraft<{
      type?: string;
      category?: string;
      subject?: string;
      description?: string;
      priority?: Priority;
      workImpact?: WorkImpact | "";
    }>(space);
    if (!d) return;
    if (d.type) setType(d.type);
    if (d.category) setCategory(d.category);
    if (d.subject) setSubject(d.subject);
    if (d.description) setDescription(d.description);
    if (d.priority) setPriority(d.priority);
    if (d.workImpact) setWorkImpact(d.workImpact);
    setDraftRestored(true);
  }, [space]);

  // Salva o CONTEÚDO do ticket a cada mudança. Nome/e-mail/telefone ficam de
  // fora de propósito: eles já têm persistência própria, com consentimento
  // explícito, e duplicá-los aqui guardaria dado pessoal por outra porta.
  useEffect(() => {
    if (doneCode) return; // já enviado — nada a rascunhar
    if (!type && !category && !subject && !description) return;
    saveDraft(space, {
      type,
      category,
      subject,
      description,
      priority,
      workImpact,
    });
  }, [
    space,
    type,
    category,
    subject,
    description,
    priority,
    workImpact,
    doneCode,
  ]);

  // Anti-bot. `siteKey` null = Turnstile desligado no servidor (ambiente
  // local/test): o widget não aparece e o envio segue normal — o backend
  // também não exige token nesse caso (ver lib/turnstile.ts).
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);

  // Pré-preenche com os dados salvos (se houver consentimento anterior e ainda
  // dentro de 1 ano). LGPD: só lê o que o próprio usuário autorizou guardar.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedRequester;
      if (!saved?.savedAt || Date.now() - saved.savedAt > ONE_YEAR_MS) {
        localStorage.removeItem(LS_KEY);
        return;
      }
      setName(saved.name ?? "");
      setEmail(saved.email ?? "");
      setPhone(saved.phone ?? "");
      setAddress(saved.address ?? {});
      setConsent(true);
      setPrefilled(true);
    } catch {
      /* ignora storage corrompido */
    }
  }, []);

  // Site key PÚBLICA do Turnstile. Falha de rede aqui nunca derruba o
  // formulário: sem site key o widget só não aparece, e quem decide se o
  // token é obrigatório é o servidor.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { siteKey?: string | null } | null) => {
        if (!cancelled) setSiteKey(data?.siteKey ?? null);
      })
      .catch(() => {
        /* Turnstile indisponível — segue sem widget. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onTurnstileToken = useCallback((t: string) => setTurnstileToken(t), []);

  const clearSaved = () => {
    try {
      localStorage.removeItem(LS_KEY);
    } catch {
      /* noop */
    }
    setName("");
    setEmail("");
    setPhone("");
    setAddress({});
    setConsent(false);
    setPrefilled(false);
  };

  const onAddress = (key: keyof AddressValues, value: string) =>
    setAddress((prev) => ({ ...prev, [key]: value }));

  const canSubmit = useMemo(
    () =>
      Boolean(type) &&
      name.trim().length >= 2 &&
      EMAIL_RE.test(email.trim()) &&
      consent &&
      // Só exige o token quando o desafio está de fato na tela.
      (!siteKey || Boolean(turnstileToken)) &&
      !sending,
    [type, name, email, consent, siteKey, turnstileToken, sending],
  );

  const inputCls = `w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:outline-none focus:ring-1 ${a.ring}`;
  const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!type) return setError("Selecione o tipo do ticket.");
    if (name.trim().length < 2) return setError("Informe o seu nome.");
    if (!EMAIL_RE.test(email.trim()))
      return setError("Informe um e-mail válido.");
    if (!consent)
      return setError("É necessário autorizar o uso dos dados (LGPD).");
    if (siteKey && !turnstileToken)
      return setError("Confirme que você não é um robô para continuar.");

    setSending(true);
    try {
      const payload = {
        space,
        type,
        category: category || undefined,
        subject: subject.trim() || undefined,
        // Só a REFERÊNCIA opaca de um projeto de fato escolhido — nunca id
        // interno. "Não sei" ou vazio não envia nada e não gera pedido de
        // vínculo. Mesmo escolhido, é só pedido: a equipe decide o resto.
        projectRef: config.showProjectSelection
          ? projectRefToSend(projectRef)
          : undefined,
        description: description || undefined,
        requesterName: name.trim(),
        requesterEmail: email.trim(),
        requesterPhone: phone || undefined,
        priority,
        desiredDate: desiredDate || undefined,
        // Endereço só viaja quando o espaço ainda o pede — nunca um resíduo
        // salvo no navegador de uma versão antiga do formulário.
        ...(config.showAddress
          ? {
              cep: address.cep || undefined,
              address: address.endereco || undefined,
              addressNumber: address.numero || undefined,
              complement: address.complemento || undefined,
              neighborhood: address.bairro || undefined,
              city: address.cidade || undefined,
              state: address.estado || undefined,
            }
          : {}),
        consent,
        workImpact: workImpact || undefined,
        turnstileToken: turnstileToken || undefined,
        website, // honeypot
      };
      // Com anexo vai multipart; sem anexo, JSON — o servidor aceita os
      // dois. Não existe upload em pedido separado: arquivo sem ticket seria
      // um jeito de encher o volume sem nunca abrir nada.
      let res: Response;
      if (files.length > 0) {
        const form = new FormData();
        form.append("dados", JSON.stringify(payload));
        for (const f of files) form.append("anexos", f);
        res = await fetch("/api/chamados", { method: "POST", body: form });
      } else {
        res = await fetch("/api/chamados", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível abrir o ticket.");
        // Token do Turnstile é de uso único: depois de gastar numa tentativa
        // recusada, reenviar o MESMO token falharia de novo. Pede outro.
        if (siteKey) {
          setTurnstileToken("");
          setTurnstileReset((n) => n + 1);
        }
        return;
      }

      // Persiste os dados do solicitante (com consentimento) por até 1 ano.
      if (consent) {
        try {
          const saved: SavedRequester = {
            savedAt: Date.now(),
            name: name.trim(),
            email: email.trim(),
            phone,
            address,
          };
          localStorage.setItem(LS_KEY, JSON.stringify(saved));
        } catch {
          /* storage indisponível — segue sem salvar */
        }
      }

      // O protocolo é o número que a pessoa guarda e cita ao ligar.
      setDoneCode(json?.ticket?.protocol ?? json?.ticket?.code ?? "—");
      // Ticket aberto: o rascunho perdeu a função e sai do navegador. Nunca
      // fica uma cópia do que já foi enviado.
      clearDraft(space);
    } catch {
      setError("Falha de conexão. Tente novamente.");
      // Não dá pra saber se a requisição chegou ao servidor; se chegou, o
      // token já foi gasto. Pedir um novo é o lado seguro do erro.
      if (siteKey) {
        setTurnstileToken("");
        setTurnstileReset((n) => n + 1);
      }
    } finally {
      setSending(false);
    }
  }

  function newTicket() {
    // Mantém a identidade do solicitante; limpa só o conteúdo do chamado.
    setType("");
    setCategory("");
    setSubject("");
    setProjectRef("");
    setDescription("");
    setPriority("MEDIUM");
    setWorkImpact("");
    setFiles([]);
    setFileError(null);
    setDesiredDate("");
    setDoneCode(null);
    setError(null);
    // Cada abertura precisa do seu próprio desafio — o anterior foi gasto.
    if (siteKey) {
      setTurnstileToken("");
      setTurnstileReset((n) => n + 1);
    }
  }

  // ---- Tela de sucesso ----------------------------------------------------
  if (doneCode) {
    return (
      <Shell config={config}>
        <div className="px-6 py-10 text-center sm:px-10">
          <div
            className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br ${a.grad}`}
          >
            <Check className="h-8 w-8 text-navy-950" strokeWidth={3} />
          </div>
          <h2 className="text-xl font-bold text-white">Ticket aberto!</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-navy-100/60">
            Guarde o número de OS abaixo para acompanhar. Enviamos uma
            confirmação para <strong className="text-white">{email}</strong>.
          </p>
          <div
            className={`mt-5 inline-block rounded-xl border ${a.sel} px-6 py-3 text-2xl font-bold tracking-wide ${a.text}`}
          >
            {doneCode}
          </div>
          <div className="mt-8">
            <button
              type="button"
              onClick={newTicket}
              className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors ${a.btn}`}
            >
              <RotateCcw className="h-4 w-4" />
              Abrir outro ticket
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  // ---- Formulário ---------------------------------------------------------
  return (
    <Shell config={config}>
      <form onSubmit={submit} className="space-y-7 px-5 py-6 sm:px-8 sm:py-8">
        {prefilled && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-navy-100/70">
            <span className="flex items-center gap-2">
              <ShieldCheck className={`h-4 w-4 ${a.text}`} />
              Preenchemos com os dados que você salvou neste navegador.
            </span>
            <button
              type="button"
              onClick={clearSaved}
              className="flex shrink-0 items-center gap-1 text-navy-100/50 transition-colors hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpar
            </button>
          </div>
        )}

        {/* Solicitante */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <p className="mb-2 text-sm font-semibold text-white">Seus dados</p>
          </div>
          <div>
            <label className={labelCls}>
              Nome <span className={a.text}>*</span>
            </label>
            <input
              className={inputCls}
              placeholder="Seu nome"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>
              E-mail <span className={a.text}>*</span>
            </label>
            <input
              type="email"
              className={inputCls}
              placeholder="voce@empresa.com"
              value={email}
              maxLength={180}
              onChange={(e) => setEmail(e.target.value)}
            />
            {config.requireRegisteredClient && (
              <p className="mt-1 text-[11px] leading-relaxed text-navy-100/45">
                Use o e-mail cadastrado no cliente ativo. O chamado será
                vinculado automaticamente à sua empresa.
              </p>
            )}
          </div>
          <div>
            <label className={labelCls}>Telefone / WhatsApp</label>
            <input
              className={inputCls}
              placeholder="(00) 00000-0000"
              value={phone}
              inputMode="tel"
              onChange={(e) => setPhone(maskPhone(e.target.value))}
            />
          </div>
        </section>

        {/* Rascunho recuperado — avisa, e deixa descartar. Preencher o
            formulário sozinho sem dizer nada seria assustador. */}
        {draftRestored && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/5 px-4 py-2.5">
            <p className="text-xs text-navy-100/70">
              Recuperamos o que você tinha começado a escrever neste navegador.
            </p>
            <button
              type="button"
              onClick={() => {
                clearDraft(space);
                setType("");
                setCategory("");
                setSubject("");
                setDescription("");
                setPriority("MEDIUM");
                setWorkImpact("");
                setDraftRestored(false);
              }}
              className="shrink-0 text-xs font-medium text-navy-100/60 underline underline-offset-2 hover:text-white"
            >
              Descartar
            </button>
          </div>
        )}

        {/* Tipo do ticket */}
        <section>
          <p className="mb-2 text-sm font-semibold text-white">
            Qual o tipo do ticket? <span className={a.text}>*</span>
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {config.types.map((t) => {
              const active = type === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setType(t.value)}
                  className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                    active
                      ? a.sel
                      : "border-white/10 bg-navy-950/40 hover:border-white/20"
                  }`}
                >
                  <span className="block text-sm font-medium text-white">
                    {t.label}
                  </span>
                  {t.hint && (
                    <span className="mt-0.5 block text-[11px] text-navy-100/40">
                      {t.hint}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Categoria / onde é */}
        {config.categories.length > 0 && (
          <section>
            <p className="mb-2 text-sm font-semibold text-white">
              Onde é o problema?
            </p>
            <div className="flex flex-wrap gap-2">
              {config.categories.map((c) => {
                const active = category === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setCategory(active ? "" : c.value)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                      active
                        ? a.sel + " text-white"
                        : "border-white/10 bg-navy-950/40 text-navy-100/70 hover:border-white/20"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Assunto — opcional: em branco, o backend compõe a partir do tipo e
            da categoria, como sempre fez. Quem escreve ganha um título melhor
            no e-mail da equipe e no card do Kanban. */}
        <section>
          <label className={labelCls} htmlFor="ticket-subject">
            Assunto (opcional)
          </label>
          <input
            id="ticket-subject"
            className={inputCls}
            placeholder="Resuma em uma linha (ex.: Impressora do setor fiscal não imprime)"
            value={subject}
            maxLength={140}
            onChange={(e) => setSubject(e.target.value)}
          />
        </section>

        {/* Projeto relacionado — só projetos liberados pelo admin e em Beta
            ou garantia válida, por referência opaca. Escolher é só PEDIDO de
            vínculo: bug/melhoria, cobrança e garantia são decididos na
            triagem. Nunca bloqueia a abertura. */}
        {config.showProjectSelection && (
          <section>
            <PortalProjectSelect
              space={space}
              value={projectRef}
              onChange={setProjectRef}
              inputCls={inputCls}
              labelCls={labelCls}
            />
          </section>
        )}

        {/* Você consegue continuar trabalhando? — insumo de prioridade e de
            fila. Quem DECIDE a prioridade final continua sendo a triagem;
            isto é o que a pessoa sente, e é a informação que separa "parei"
            de "dá para esperar". */}
        <section>
          <label className={labelCls}>
            Você consegue continuar trabalhando?
          </label>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {WORK_IMPACTS.map((opt) => {
              const active = workImpact === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setWorkImpact(active ? "" : opt.value)}
                  aria-pressed={active}
                  className={`rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                    active ? a.sel : "border-white/10 hover:border-white/25"
                  }`}
                >
                  <span className="block font-medium text-white">
                    {opt.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-navy-100/50">
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Descrição */}
        <section>
          <label className={labelCls}>Descrição (opcional)</label>
          <textarea
            className={`${inputCls} min-h-[96px] resize-y`}
            placeholder="Conte o que está acontecendo, desde quando, e o que já tentou."
            value={description}
            maxLength={4000}
            onChange={(e) => setDescription(e.target.value)}
          />
        </section>

        {/* Anexos — evidência do problema. A validação aqui é conveniência:
            a decisão é do servidor, que revalida o conjunto inteiro antes de
            gravar (ver api/chamados/route.ts). */}
        <section>
          <label className={labelCls}>
            Anexos (opcional) — print, PDF, documento ou vídeo curto
          </label>
          <input
            type="file"
            multiple
            accept={ACCEPT_ATTRIBUTE}
            className={`${inputCls} cursor-pointer file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-sm file:text-white`}
            onChange={(e) => {
              const escolhidos = Array.from(e.target.files ?? []);
              const rejeicao = rejectAttachmentSet(
                escolhidos.map((f) => ({
                  name: f.name,
                  type: f.type,
                  size: f.size,
                })),
              );
              if (rejeicao) {
                setFileError(rejeicao.message);
                setFiles([]);
                e.target.value = "";
                return;
              }
              setFileError(null);
              setFiles(escolhidos);
            }}
          />
          <p className="mt-1.5 text-xs text-navy-100/50">
            Até {MAX_ATTACHMENTS_PER_TICKET} arquivos, 10 MB cada.
          </p>
          {fileError && (
            <p className="mt-1.5 text-xs text-red-300">{fileError}</p>
          )}
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((f) => (
                <li
                  key={f.name}
                  className="flex items-center justify-between rounded-md border border-white/10 px-3 py-1.5 text-xs text-navy-100/70"
                >
                  <span className="truncate">{f.name}</span>
                  <span className="ml-3 shrink-0 text-navy-100/40">
                    {formatBytes(f.size)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Prioridade + prazo */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Prioridade</label>
            <div className="grid grid-cols-4 gap-1.5">
              {PRIORITIES.map((p) => {
                const active = priority === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-all ${
                      active
                        ? a.sel + " text-white"
                        : "border-white/10 bg-navy-950/40 text-navy-100/60 hover:border-white/20"
                    }`}
                  >
                    {PRIORITY_LABELS[p]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-navy-100/40">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              {config.priorityNote}
            </p>
          </div>
          {config.showDesiredDate && (
            <div>
              <label className={labelCls}>Prazo desejado (opcional)</label>
              <input
                type="date"
                className={`${inputCls} [color-scheme:dark]`}
                value={desiredDate}
                onChange={(e) => setDesiredDate(e.target.value)}
              />
            </div>
          )}
        </section>

        {/* Endereço opcional */}
        {config.showAddress && (
          <section>
            <AddressFieldset
              values={address}
              onChange={onAddress}
              accent={config.brand.accent}
              title="Endereço (opcional)"
            />
          </section>
        )}

        {/* Honeypot (escondido de humanos) */}
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className="absolute left-[-9999px] h-0 w-0 opacity-0"
          aria-hidden="true"
        />

        {/* Consentimento LGPD */}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className={`mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-navy-950 ${a.check}`}
          />
          <span className="text-xs leading-relaxed text-navy-100/60">
            Autorizo o uso dos meus dados (nome, e-mail e contato) para abertura
            e acompanhamento deste ticket e o armazenamento no meu navegador por
            até 1 ano, para facilitar próximas aberturas — conforme a LGPD (Lei
            13.709/2018) e as práticas de privacidade aplicáveis. Posso limpar
            esses dados a qualquer momento.
          </span>
        </label>

        {/* Anti-bot — só renderiza quando o servidor entregou uma site key. */}
        {siteKey && (
          <TurnstileWidget
            siteKey={siteKey}
            onToken={onTurnstileToken}
            resetKey={turnstileReset}
          />
        )}

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${a.btn}`}
        >
          {sending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Enviando…
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              Abrir ticket
            </>
          )}
        </button>
      </form>
    </Shell>
  );
}

/** Casca da página: fundo escuro, cartão centralizado e cabeçalho da marca. */
function Shell({
  config,
  children,
}: {
  config: TicketFormConfig;
  children: React.ReactNode;
}) {
  const { brand, intro } = config;
  return (
    <div className="flex min-h-screen items-start justify-center bg-navy-950 px-4 py-8 sm:items-center">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-white/10 bg-navy-900/70 shadow-2xl">
        {/* Cabeçalho da marca */}
        <div
          className="flex items-center gap-3 px-5 py-5 text-navy-950 sm:px-8"
          style={{
            background: `linear-gradient(135deg, ${brand.color}, ${brand.colorTo})`,
          }}
        >
          {brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={brand.logoUrl}
              alt={brand.name}
              className="h-10 w-auto max-w-[160px] object-contain"
            />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/15 text-lg font-bold">
              {brand.initial}
            </div>
          )}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest opacity-80">
              {brand.tagline}
            </p>
            <p className="text-lg font-bold leading-tight">{brand.name}</p>
          </div>
        </div>

        {/* Intro */}
        <div className="border-b border-white/5 px-5 py-5 sm:px-8">
          <h1 className="text-lg font-bold text-white">{intro.title}</h1>
          <p className="mt-1 text-sm text-navy-100/60">{intro.subtitle}</p>
        </div>

        {children}

        <p className="px-5 pb-5 text-center text-[11px] text-navy-100/30 sm:px-8">
          {brand.name} · Powered by LeadForge OS
        </p>
      </div>
    </div>
  );
}

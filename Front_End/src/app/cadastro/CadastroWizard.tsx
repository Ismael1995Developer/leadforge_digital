"use client";

import { useEffect, useRef, useState } from "react";

import { cepDigits, type CepAddress } from "@backend/lib/cep";
import { BR_STATES } from "@backend/lib/prospect/scrape/br-locations";
import { maskCpfCnpj, maskEmail, maskPhone } from "@backend/lib/shared/masks";
import {
  formatSignupPlanChoice,
  parseSignupPlanChoice,
  SIGNUP_PLAN_COOKIE,
} from "@backend/lib/saas-signup/destination";
import {
  SIGNUP_PRIVACY_PATH,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_PATH,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import {
  SIGNUP_PRODUCT_KEY,
  type SignupProductKey,
} from "@backend/lib/saas-signup/products";
import { ResumoContratacao } from "./ResumoContratacao";
import { TurnstileWidget } from "@frontend/components/TurnstileWidget";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadeCompleta,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { ProgressBar } from "@/components/panel/shared/ProgressBar";

const STEPS = [
  "Organização",
  "Dados pessoais",
  "Endereço",
  "Acesso",
  "E-mail",
] as const;
const TOTAL_STEPS = STEPS.length;
/** Depois disto sem token o Turnstile ganha um aviso (033.C5). */
const TURNSTILE_SLOW_MS = 10_000;

const maskCep = (value: string) => {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : digits;
};

interface ContactForm {
  fullName: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  phone: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

const EMPTY_CONTACT: ContactForm = {
  fullName: "",
  personType: "PF",
  cpfCnpj: "",
  phone: "",
  zipCode: "",
  streetName: "",
  streetNumber: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
};

export function CadastroWizard({
  produto = SIGNUP_PRODUCT_KEY,
}: {
  /** Produto do cadastro, já validado no servidor (lista fechada). */
  produto?: SignupProductKey;
} = {}) {
  const [step, setStep] = useState(1);
  const [organizationName, setOrganizationName] = useState("");
  const [contact, setContact] = useState<ContactForm>(EMPTY_CONTACT);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  // "loading" até o fetch da chave terminar; "none" = sem chave (o cadastro não
  // pode seguir: o servidor sempre exige o Turnstile).
  const [siteKeyState, setSiteKeyState] = useState<
    "loading" | "ready" | "none"
  >("loading");
  const [turnstileSlow, setTurnstileSlow] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [maioridade, setMaioridade] =
    useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const [cepStatus, setCepStatus] = useState<
    "idle" | "searching" | "notfound" | "unavailable"
  >("idle");
  const lastCep = useRef("");
  const [turnstileToken, setTurnstileToken] = useState("");
  // Código de indicação da URL (`/cadastro?ref=CODIGO`); o servidor valida.
  const [ref, setRef] = useState("");
  // Plano e ciclo escolhidos no site (`?plano=plus&ciclo=yearly`): lista fechada.
  // O PRODUTO vem validado do servidor (prop), nunca da URL no navegador.
  const [planChoice, setPlanChoice] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [code, setCode] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    setMounted(true);
    const params = new URLSearchParams(window.location.search);
    setRef(params.get("ref") ?? "");
    const choice = parseSignupPlanChoice(
      `${params.get("plano") ?? ""}.${params.get("ciclo") ?? ""}`,
    );
    setPlanChoice(choice ? formatSignupPlanChoice(choice) : null);
    fetch("/api/turnstile")
      .then((response) => (response.ok ? response.json() : { siteKey: null }))
      .then((json: { siteKey?: string | null }) => {
        setSiteKey(json.siteKey ?? null);
        setSiteKeyState(json.siteKey ? "ready" : "none");
      })
      .catch(() => {
        setSiteKey(null);
        setSiteKeyState("none");
      });
  }, []);

  // 033.C5: avisa quando o desafio demora (script bloqueado, rede lenta).
  useEffect(() => {
    if (step !== 4 || siteKeyState !== "ready" || turnstileToken) {
      setTurnstileSlow(false);
      return;
    }
    const timer = setTimeout(() => setTurnstileSlow(true), TURNSTILE_SLOW_MS);
    return () => clearTimeout(timer);
  }, [step, siteKeyState, turnstileToken, turnstileReset]);

  // 033.C4: endereço pelo CEP (ViaCEP). Falha ou CEP desconhecido não bloqueia:
  // o preenchimento manual continua valendo.
  const lookupCep = async (zip: string) => {
    const digits = cepDigits(zip);
    if (digits.length !== 8 || lastCep.current === digits) return;
    lastCep.current = digits;
    setCepStatus("searching");
    // Feature-036: pelo servidor (ViaCEP → BrasilAPI), sem depender de CORS
    // no navegador; "não encontrado" e "falha de rede" são estados distintos.
    let found: CepAddress | null = null;
    let notFound = false;
    try {
      const res = await fetch(`/api/public/cep/${digits}`);
      notFound = res.status === 404;
      const body = res.ok
        ? ((await res.json().catch(() => null)) as {
            address?: CepAddress;
          } | null)
        : null;
      found = body?.address ?? null;
    } catch {
      found = null;
    }
    if (lastCep.current !== digits) return;
    if (!found) {
      setCepStatus(notFound ? "notfound" : "unavailable");
      return;
    }
    setCepStatus("idle");
    setContact((current) => ({
      ...current,
      streetName: found.address || current.streetName,
      neighborhood: found.neighborhood || current.neighborhood,
      city: found.city || current.city,
      state: BR_STATES.some((uf) => uf.uf === found.state)
        ? found.state
        : current.state,
    }));
  };

  const setField = <K extends keyof ContactForm>(
    key: K,
    value: ContactForm[K],
  ) => setContact((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/cadastro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationName,
          email,
          password,
          contact: {
            ...contact,
            complement: contact.complement || undefined,
          },
          acceptTerms: acceptedTerms,
          termsVersion: SIGNUP_TERMS_VERSION,
          privacyVersion: SIGNUP_PRIVACY_VERSION,
          ...maioridadePayload(maioridade),
          ...(turnstileToken ? { turnstileToken } : {}),
          ...(ref ? { ref } : {}),
          ...(produto !== SIGNUP_PRODUCT_KEY ? { produto } : {}),
          // Feature-036: plano/ciclo também no rascunho (outro aparelho).
          ...(planChoice
            ? {
                plano: planChoice.split(".")[0],
                ciclo: planChoice.split(".")[1],
              }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        // Feature-036: 400 (validação) e 429 são recusados ANTES de o
        // servidor gastar o token; só nos outros casos o desafio é refeito.
        if (res.status !== 400 && res.status !== 429) {
          setTurnstileReset((value) => value + 1);
        }
        setError(json.error ?? "Não foi possível concluir o cadastro.");
        return;
      }
      // Plano e ciclo seguem num cookie curto até a tela de contratação
      // (não são segredo e não decidem preço: o servidor cota de novo).
      if (produto === "erp_juridico" && planChoice) {
        document.cookie = `${SIGNUP_PLAN_COOKIE}=${planChoice}; path=/; max-age=7200; samesite=lax`;
      }
      setStep(5);
    } catch {
      setError("Não foi possível concluir o cadastro.");
    } finally {
      setLoading(false);
    }
  };

  const confirmCode = async () => {
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/auth/verificar-email/codigo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Código inválido ou expirado.");
        return;
      }
      setConfirmed(true);
    } catch {
      setError("Não foi possível confirmar o e-mail.");
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(null);
    setInfo(null);
    const res = await fetch("/api/auth/verificar-email/reenviar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (res?.status === 429) {
      setError("Muitas tentativas. Aguarde alguns minutos e tente de novo.");
      return;
    }
    setInfo(
      `Se ${maskEmail(email)} puder receber a mensagem, enviamos um novo código. Só o código mais recente vale. Confira também o spam.`,
    );
  };

  const errorBlock = error ? (
    <p id="cadastro-erro" role="alert" className="text-sm text-red-600">
      {error}
    </p>
  ) : null;

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground">
      <div className="mx-auto w-full max-w-lg">
        <Card>
          <CardHeader className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Etapa {step} de {TOTAL_STEPS}
            </p>
            <ol className="flex flex-wrap gap-2">
              {STEPS.map((label, index) => {
                const current = index + 1 === step;
                return (
                  <li key={label} aria-current={current ? "step" : undefined}>
                    <Badge variant={current ? "secondary" : "default"}>
                      {label}
                    </Badge>
                  </li>
                );
              })}
            </ol>
            <ProgressBar
              percent={(step / TOTAL_STEPS) * 100}
              label="Progresso do cadastro"
              valueText={`Etapa ${step} de ${TOTAL_STEPS}`}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {!mounted ? <Skeleton className="h-11 w-full" /> : null}
            {mounted ? (
              <ResumoContratacao productKey={produto} planChoice={planChoice} />
            ) : null}

            {mounted && step === 1 ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  setStep(2);
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="organizacao">Nome da organização</Label>
                  <Input
                    id="organizacao"
                    name="organizationName"
                    autoComplete="organization"
                    value={organizationName}
                    onChange={(event) =>
                      setOrganizationName(event.target.value)
                    }
                    required
                    minLength={2}
                    maxLength={120}
                  />
                </div>
                <Button
                  type="submit"
                  variant="primaryContrast"
                  className="w-full"
                >
                  Continuar
                </Button>
              </form>
            ) : null}

            {mounted && step === 2 ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!maioridadeCompleta(maioridade)) return;
                  setStep(3);
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="nome">Nome completo</Label>
                  <Input
                    id="nome"
                    autoComplete="name"
                    value={contact.fullName}
                    onChange={(event) =>
                      setField("fullName", event.target.value)
                    }
                    required
                    minLength={5}
                    maxLength={120}
                  />
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">
                    Tipo de pessoa
                  </legend>
                  <div className="flex gap-4">
                    {(["PF", "PJ"] as const).map((type) => (
                      <label
                        key={type}
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          type="radio"
                          name="personType"
                          value={type}
                          checked={contact.personType === type}
                          onChange={() => {
                            setField("personType", type);
                            setField("cpfCnpj", "");
                          }}
                        />
                        {type === "PF" ? "Pessoa física" : "Pessoa jurídica"}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="space-y-2">
                  <Label htmlFor="documento">
                    {contact.personType === "PF" ? "CPF" : "CNPJ"}
                  </Label>
                  <Input
                    id="documento"
                    inputMode="numeric"
                    value={contact.cpfCnpj}
                    onChange={(event) =>
                      setField(
                        "cpfCnpj",
                        maskCpfCnpj(event.target.value, contact.personType),
                      )
                    }
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="telefone">Telefone (com DDD)</Label>
                  <Input
                    id="telefone"
                    type="tel"
                    autoComplete="tel"
                    value={contact.phone}
                    onChange={(event) =>
                      setField("phone", maskPhone(event.target.value))
                    }
                    required
                  />
                </div>
                <MaioridadeCampos
                  idPrefix="cadastro"
                  value={maioridade}
                  onChange={setMaioridade}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(1)}
                  >
                    Voltar
                  </Button>
                  <Button
                    type="submit"
                    variant="primaryContrast"
                    disabled={!maioridadeCompleta(maioridade)}
                  >
                    Continuar
                  </Button>
                </div>
              </form>
            ) : null}

            {mounted && step === 3 ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  setStep(4);
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="cep">CEP</Label>
                  <Input
                    id="cep"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    value={contact.zipCode}
                    onChange={(event) => {
                      const masked = maskCep(event.target.value);
                      setField("zipCode", masked);
                      if (cepDigits(masked).length < 8) {
                        lastCep.current = "";
                        setCepStatus("idle");
                      }
                      void lookupCep(masked);
                    }}
                    aria-describedby="cep-ajuda"
                    required
                  />
                  <p
                    id="cep-ajuda"
                    role="status"
                    className="text-sm text-muted-foreground"
                  >
                    {cepStatus === "searching"
                      ? "Buscando o endereço…"
                      : cepStatus === "notfound"
                        ? "CEP não encontrado. Confira os números ou preencha o endereço manualmente."
                        : cepStatus === "unavailable"
                          ? "Não deu para buscar o CEP agora. Preencha o endereço manualmente."
                          : "Digite o CEP para preencher o endereço."}
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="rua">Rua</Label>
                    <Input
                      id="rua"
                      autoComplete="address-line1"
                      value={contact.streetName}
                      onChange={(event) =>
                        setField("streetName", event.target.value)
                      }
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="numero">Número</Label>
                    <Input
                      id="numero"
                      value={contact.streetNumber}
                      onChange={(event) =>
                        setField("streetNumber", event.target.value)
                      }
                      required
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="complemento">Complemento (opcional)</Label>
                  <Input
                    id="complemento"
                    autoComplete="address-line2"
                    value={contact.complement}
                    onChange={(event) =>
                      setField("complement", event.target.value)
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bairro">Bairro</Label>
                  <Input
                    id="bairro"
                    value={contact.neighborhood}
                    onChange={(event) =>
                      setField("neighborhood", event.target.value)
                    }
                    required
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="cidade">Cidade</Label>
                    <Input
                      id="cidade"
                      autoComplete="address-level2"
                      value={contact.city}
                      onChange={(event) => setField("city", event.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="uf">UF</Label>
                    <select
                      id="uf"
                      autoComplete="address-level1"
                      value={contact.state}
                      onChange={(event) =>
                        setField("state", event.target.value)
                      }
                      required
                      className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="">Selecione</option>
                      {BR_STATES.map((uf) => (
                        <option key={uf.uf} value={uf.uf}>
                          {uf.uf} — {uf.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(2)}
                  >
                    Voltar
                  </Button>
                  <Button type="submit" variant="primaryContrast">
                    Continuar
                  </Button>
                </div>
              </form>
            ) : null}

            {mounted && step === 4 ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="email">E-mail</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? "cadastro-erro" : undefined}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="senha">Senha</Label>
                  <PasswordInput
                    variant="ui"
                    id="senha"
                    name="password"
                    autoComplete="new-password"
                    value={password}
                    aria-invalid={error ? true : undefined}
                    aria-describedby="senha-ajuda"
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={8}
                  />
                  <p id="senha-ajuda" className="text-sm text-muted-foreground">
                    Mínimo de 8 caracteres. Sem cartão.
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <input
                    id="aceite"
                    type="checkbox"
                    className="mt-1"
                    checked={acceptedTerms}
                    onChange={(event) => setAcceptedTerms(event.target.checked)}
                    required
                  />
                  <label htmlFor="aceite" className="text-sm">
                    Li e aceito os{" "}
                    <a
                      className="underline"
                      href={SIGNUP_TERMS_PATH}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Termos de Uso
                    </a>{" "}
                    e a{" "}
                    <a
                      className="underline"
                      href={SIGNUP_PRIVACY_PATH}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Política de Privacidade
                    </a>
                    , inclusive o tratamento dos meus dados (LGPD).
                  </label>
                </div>
                {siteKeyState === "ready" && siteKey ? (
                  <div className="space-y-2">
                    <TurnstileWidget
                      siteKey={siteKey}
                      onToken={setTurnstileToken}
                      resetKey={turnstileReset}
                    />
                    {!turnstileToken ? (
                      <p
                        role="status"
                        className="text-sm text-muted-foreground"
                      >
                        {turnstileSlow
                          ? "A verificação de segurança está demorando. Se ela não aparecer, recarregue a página."
                          : "Aguarde a verificação de segurança para continuar."}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {siteKeyState === "none" ? (
                  <p role="alert" className="text-sm text-red-600">
                    Não foi possível carregar a verificação de segurança.
                    Recarregue a página para continuar.
                  </p>
                ) : null}
                {errorBlock}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setError(null);
                      setStep(3);
                    }}
                  >
                    Voltar
                  </Button>
                  <Button
                    type="submit"
                    variant="primaryContrast"
                    disabled={
                      loading ||
                      siteKeyState !== "ready" ||
                      !turnstileToken ||
                      !acceptedTerms ||
                      !maioridadeCompleta(maioridade)
                    }
                  >
                    {loading ? "Enviando…" : "Criar conta"}
                  </Button>
                </div>
              </form>
            ) : null}

            {mounted && step === 5 && !confirmed ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void confirmCode();
                }}
              >
                <h1 className="text-xl font-semibold">Confirme seu e-mail</h1>
                <p className="text-sm text-muted-foreground">
                  Se o endereço <strong>{maskEmail(email)}</strong> puder
                  receber a mensagem, enviamos um código de 6 dígitos. Digite-o
                  abaixo nesta mesma aba. A organização ainda não existe e a
                  promoção não começou.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="codigo">Código recebido por e-mail</Label>
                  <Input
                    id="codigo"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/\D/g, ""))
                    }
                    required
                  />
                </div>
                {errorBlock}
                {info ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    {info}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    variant="primaryContrast"
                    disabled={loading || code.length !== 6}
                  >
                    {loading ? "Confirmando…" : "Confirmar e-mail"}
                  </Button>
                  <Button type="button" variant="outline" onClick={resend}>
                    Reenviar código
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setCode("");
                      setTurnstileToken("");
                      setTurnstileReset((value) => value + 1);
                      setStep(4);
                    }}
                  >
                    Trocar e-mail
                  </Button>
                </div>
              </form>
            ) : null}

            {mounted && step === 5 && confirmed ? (
              <div className="space-y-3">
                <h1 className="text-xl font-semibold">E-mail confirmado</h1>
                <p className="text-sm">
                  Pronto. Agora entre e continue em{" "}
                  <a className="underline" href="/cadastro/painel">
                    /cadastro/painel
                  </a>
                  .
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

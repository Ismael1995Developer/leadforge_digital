"use client";

import { useEffect, useState } from "react";

import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import {
  formatSignupPlanChoice,
  parseSignupPlanChoice,
  SIGNUP_PLAN_COOKIE,
} from "@backend/lib/saas-signup/destination";
import {
  SIGNUP_PRODUCT_KEY,
  type SignupProductKey,
} from "@backend/lib/saas-signup/products";
import { TurnstileWidget } from "@frontend/components/TurnstileWidget";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { ProgressBar } from "@/components/panel/shared/ProgressBar";

const STEPS = ["Organização", "Dados", "Acesso", "E-mail"] as const;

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
      .then((json: { siteKey?: string | null }) =>
        setSiteKey(json.siteKey ?? null),
      )
      .catch(() => setSiteKey(null));
  }, []);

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
          ...(turnstileToken ? { turnstileToken } : {}),
          ...(ref ? { ref } : {}),
          ...(produto !== SIGNUP_PRODUCT_KEY ? { produto } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setTurnstileReset((value) => value + 1);
        setError(json.error ?? "Não foi possível concluir o cadastro.");
        return;
      }
      // Plano e ciclo seguem num cookie curto até a tela de contratação
      // (não são segredo e não decidem preço: o servidor cota de novo).
      if (produto === "erp_juridico" && planChoice) {
        document.cookie = `${SIGNUP_PLAN_COOKIE}=${planChoice}; path=/; max-age=7200; samesite=lax`;
      }
      setStep(4);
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
    await fetch("/api/auth/verificar-email/reenviar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => undefined);
    setInfo("Se o e-mail puder receber a mensagem, enviamos um novo código.");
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
            <p className="text-sm text-muted-foreground">Etapa {step} de 4</p>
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
              percent={(step / 4) * 100}
              label="Progresso do cadastro"
              valueText={`Etapa ${step} de 4`}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {!mounted ? <Skeleton className="h-11 w-full" /> : null}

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
                <div className="space-y-2">
                  <Label htmlFor="cep">CEP</Label>
                  <Input
                    id="cep"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    value={contact.zipCode}
                    onChange={(event) =>
                      setField("zipCode", maskCep(event.target.value))
                    }
                    required
                  />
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
                    <Input
                      id="uf"
                      autoComplete="address-level1"
                      maxLength={2}
                      value={contact.state}
                      onChange={(event) =>
                        setField("state", event.target.value.toUpperCase())
                      }
                      required
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(1)}
                  >
                    Voltar
                  </Button>
                  <Button type="submit" variant="primaryContrast">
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
                  <Input
                    id="senha"
                    name="password"
                    type="password"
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
                {siteKey ? (
                  <TurnstileWidget
                    siteKey={siteKey}
                    onToken={setTurnstileToken}
                    resetKey={turnstileReset}
                  />
                ) : null}
                {errorBlock}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setError(null);
                      setStep(2);
                    }}
                  >
                    Voltar
                  </Button>
                  <Button
                    type="submit"
                    variant="primaryContrast"
                    disabled={loading}
                  >
                    {loading ? "Enviando…" : "Criar conta"}
                  </Button>
                </div>
              </form>
            ) : null}

            {mounted && step === 4 && !confirmed ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void confirmCode();
                }}
              >
                <h1 className="text-xl font-semibold">Confirme seu e-mail</h1>
                <p className="text-sm text-muted-foreground">
                  Se o endereço puder receber a mensagem, enviamos um código de
                  6 dígitos. Digite-o abaixo. A organização ainda não existe e a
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
                </div>
              </form>
            ) : null}

            {mounted && step === 4 && confirmed ? (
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

"use client";

/**
 * "Ver detalhes" de uma empresa coletada — mostra tudo que o backend já tem
 * (a listagem principal fica enxuta de propósito, ver GoogleMapsProspectingView).
 * Reaproveita o Modal padrão do painel, não um componente novo de overlay.
 */

import {
  Building2,
  FileText,
  Globe,
  Instagram,
  Facebook,
  Linkedin,
  Youtube,
  Mail,
  Phone,
  MapPin,
  Star,
  Tag,
  ExternalLink,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";

export interface ScrapeCompanyDetailDTO {
  id: string;
  name: string;
  legalName: string | null;
  tradeName: string | null;
  cnpj: string | null;
  category: string | null;
  description: string | null;
  mapsUrl: string | null;
  address: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  emails: string[];
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  linkedin: string | null;
  youtube: string | null;
  rating: number | null;
  reviewCount: number | null;
  openingHours: unknown;
}

function formatOpeningHours(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter(Boolean).join(" · ");
  if (typeof value === "object" && "summary" in value) {
    const summary = (value as { summary?: unknown }).summary;
    return typeof summary === "string" ? summary : null;
  }
  return null;
}

function Row({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: React.ElementType;
  label: string;
  value: string | null;
  href?: string;
}) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2 py-1.5 text-sm">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-navy-100/40" />
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-navy-100/40">
          {label}
        </p>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="break-words text-orange-400 hover:underline"
          >
            {value}
          </a>
        ) : (
          <p className="break-words text-white">{value}</p>
        )}
      </div>
    </div>
  );
}

/**
 * `website` normalizado pra link clicável de verdade. Quase sempre já vem
 * com protocolo (o worker só aceita `href` iniciado por "http" na maioria
 * dos caminhos de extração — ver `Back_end/workers/google-maps-scraper/scraper.py`,
 * `extract_social_links`/seletor `authority`), mas UM caminho de fallback
 * (aria-label "Site: dominio.com.br" sem link `<a>` nenhum por perto) pode
 * gravar só o domínio, sem protocolo. Mesmo tratamento já usado em
 * `ClienteDetail.tsx` pro `Client.website` — reaproveitado aqui, não
 * reinventado. Instagram/Facebook/LinkedIn/YouTube e o link do Google Maps
 * (`mapsUrl`) NÃO precisam disso: o worker só os grava quando já são URL
 * absoluta (checado por auditoria de código, sem exceção). Nunca inventa
 * link a partir do NOME da empresa — só normaliza um valor que já existe.
 */
export function normalizeWebsiteHref(
  website: string | null,
): string | undefined {
  if (!website) return undefined;
  return website.startsWith("http") ? website : `https://${website}`;
}

function buildAddress(c: ScrapeCompanyDetailDTO): string | null {
  const structured = [
    c.street ? `${c.street}${c.number ? `, ${c.number}` : ""}` : null,
    c.complement,
    c.neighborhood,
  ]
    .filter(Boolean)
    .join(" — ");
  const cityState = [c.city, c.state].filter(Boolean).join(" - ");
  const parts = [structured || c.address, cityState, c.zipCode].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function CompanyDetailsModal({
  company,
  onClose,
}: {
  company: ScrapeCompanyDetailDTO;
  onClose: () => void;
}) {
  const address = buildAddress(company);
  return (
    <Modal title={company.name} onClose={onClose}>
      <div className="space-y-1">
        {company.mapsUrl && (
          <a
            href={company.mapsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="mb-2 inline-flex items-center gap-1 text-xs text-orange-400 hover:underline"
          >
            Ver no Google Maps <ExternalLink className="h-3 w-3" />
          </a>
        )}

        <Row icon={Building2} label="Razão social" value={company.legalName} />
        <Row icon={Building2} label="Nome fantasia" value={company.tradeName} />
        <Row
          icon={FileText}
          label="CNPJ"
          value={
            company.cnpj
              ? company.cnpj.replace(
                  /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
                  "$1.$2.$3/$4-$5",
                )
              : null
          }
        />
        <Row icon={Tag} label="Categoria/segmento" value={company.category} />
        <Row icon={MapPin} label="Endereço" value={address} />

        <Row icon={Phone} label="Telefone" value={company.phone} />
        <Row
          icon={Phone}
          label="WhatsApp (confirmado)"
          value={company.whatsapp}
          href={
            company.whatsapp
              ? `https://wa.me/${company.whatsapp.replace(/\D/g, "")}`
              : undefined
          }
        />
        <Row
          icon={Mail}
          label="E-mail"
          value={company.email}
          href={company.email ? `mailto:${company.email}` : undefined}
        />
        {company.emails.length > 1 && (
          <Row
            icon={Mail}
            label="Outros e-mails"
            value={company.emails.filter((e) => e !== company.email).join(", ")}
          />
        )}
        <Row
          icon={Globe}
          label="Site"
          value={company.website}
          href={normalizeWebsiteHref(company.website)}
        />
        <Row
          icon={Instagram}
          label="Instagram"
          value={company.instagram}
          href={company.instagram ?? undefined}
        />
        <Row
          icon={Facebook}
          label="Facebook"
          value={company.facebook}
          href={company.facebook ?? undefined}
        />
        <Row
          icon={Linkedin}
          label="LinkedIn"
          value={company.linkedin}
          href={company.linkedin ?? undefined}
        />
        <Row
          icon={Youtube}
          label="YouTube"
          value={company.youtube}
          href={company.youtube ?? undefined}
        />
        <Row
          icon={Star}
          label="Avaliação"
          value={
            company.rating != null
              ? `${company.rating.toFixed(1)}${
                  company.reviewCount != null
                    ? ` (${company.reviewCount} avaliações)`
                    : ""
                }`
              : null
          }
        />
        <Row
          icon={Star}
          label="Horário de funcionamento"
          value={formatOpeningHours(company.openingHours)}
        />
        {company.description && (
          <div className="mt-3 rounded-lg border border-white/10 bg-navy-950/30 p-3">
            <p className="mb-1 text-[11px] uppercase tracking-wide text-navy-100/40">
              Descrição
            </p>
            <p className="text-sm text-navy-100/70">{company.description}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

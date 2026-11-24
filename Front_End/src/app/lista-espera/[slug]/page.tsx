import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WaitlistForm } from "@frontend/components/forms/WaitlistForm";
import { prisma } from "@backend/lib/prisma";
import { getPublicWaitlist } from "@backend/lib/saas-waitlist/repository";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const list = await getPublicWaitlist(prisma, slug);
  if (!list) return { title: "Lista de espera", robots: { index: false } };
  return {
    title: list.title,
    description: list.description.slice(0, 160),
    // Por padrão a lista não é indexada; só aparece em busca se o Master liberar.
    robots: list.noindex ? { index: false, follow: false } : undefined,
  };
}

/** Página pública da lista de espera (Feature-055.2). Sem sessão, de propósito. */
export default async function WaitlistPage({ params }: Props) {
  const { slug } = await params;
  const list = await getPublicWaitlist(prisma, slug);
  if (!list) notFound();
  return (
    <main className="mx-auto w-full max-w-xl space-y-6 px-4 py-12">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{list.title}</h1>
        <p className="text-muted-foreground">{list.description}</p>
      </header>
      <WaitlistForm slug={slug} list={list} />
      <p className="text-sm text-muted-foreground">
        Quer sair da lista?{" "}
        <Link href={`/lista-espera/${slug}/sair`} className="underline">
          Remover meu e-mail
        </Link>
        .
      </p>
    </main>
  );
}

import Link from "next/link"
import { Button } from "@frontend/components/ui/Button"
import { CookieBanner } from "@website/features/cookies/components/CookieBanner"

export default function DevPage() {
  return (
    <div className="p-6 space-y-8">
      <nav className="flex gap-4 text-sm">
        <Link href="/dev" className="text-orange-600 dark:text-orange-400 font-medium">
          Início
        </Link>
        <Link href="/dev/components" className="text-zinc-600 dark:text-zinc-400 hover:underline">
          Componentes
        </Link>
        <Link href="/dev/layouts" className="text-zinc-600 dark:text-zinc-400 hover:underline">
          Layouts
        </Link>
        <Link href="/dev/pages" className="text-zinc-600 dark:text-zinc-400 hover:underline">
          Páginas
        </Link>
      </nav>

      <section>
        <h2 className="text-lg font-semibold mb-2">Botão</h2>
        <Button>Teste</Button>
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-2">Cookie Banner</h2>
        <CookieBanner />
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-4">Páginas inteiras</h2>
        <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-3">
          Abra em nova aba para ver a página completa (header + conteúdo + footer), independente do layout /dev.
        </p>
        <ul className="flex flex-wrap gap-3">
          <li>
            <Link
              href="app/dev/"
              target="_blank"5
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-sm transition-colors"
            >
              Ver página
              <span className="text-zinc-400" aria-hidden>↗</span>
            </Link>
          </li>
        </ul>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-2">
          Novas páginas: crie <code className="bg-zinc-200 dark:bg-zinc-700 px-1 rounded">app/dev/pages/[nome]/page.tsx</code> e adicione o link aqui.
        </p>
      </section>
    </div>
  )
}
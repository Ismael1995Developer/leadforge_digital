/**
 * Skeleton do painel no formato do conteúdo que vai chegar, para a tela não
 * pular quando os dados aparecem (`docs/padroes-ux-ui.md`, regras 7 e 8).
 * Segue o visual que o `ReportSkeleton` e as telas SaaS já repetiam
 * (`border-white/10 bg-white/5`, `aria-busy`). Sem "use client": serve em
 * `loading.tsx` (Server) e dentro das views cliente.
 *
 * - `list`: linhas empilhadas (propostas, templates, arquivos, cobranças).
 * - `table`: linhas finas de tabela (use dentro de uma célula com colSpan).
 * - `board`: colunas com cartões (quadros de tarefas, projetos, CRM).
 * - `columns`: cartões de seção lado a lado (Meu Dia), na altura do vazio.
 * - `cards`: indicadores em grade e um bloco grande (dashboards).
 * - `page`: título + lista, para o `loading.tsx` genérico de rota.
 */

import { cn } from "@/utils/utils";

type Variant = "list" | "table" | "board" | "columns" | "cards" | "page";

const BLOCK = "animate-pulse rounded-xl border border-white/10 bg-white/5";

function range(n: number) {
  return Array.from({ length: n }, (_, i) => i);
}

export function PanelSkeleton({
  variant = "list",
  count,
  label = "Carregando",
}: {
  variant?: Variant;
  /** Linhas (list/table/page), colunas (board/columns) ou indicadores (cards). */
  count?: number;
  /** Texto para leitor de tela. */
  label?: string;
}) {
  return (
    <div aria-busy="true" aria-label={label} role="status">
      {variant === "list" && <ListRows rows={count ?? 5} />}
      {variant === "table" && <TableRows rows={count ?? 6} />}
      {variant === "board" && <BoardColumns columns={count ?? 4} />}
      {variant === "columns" && <GridColumns columns={count ?? 3} />}
      {variant === "cards" && <CardsGrid tiles={count ?? 4} />}
      {variant === "page" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className={cn(BLOCK, "h-8 w-48")} />
            <div className={cn(BLOCK, "h-9 w-32")} />
          </div>
          <ListRows rows={count ?? 6} />
        </div>
      )}
    </div>
  );
}

function ListRows({ rows }: { rows: number }) {
  return (
    <div className="space-y-2">
      {range(rows).map((i) => (
        <div key={i} className={cn(BLOCK, "h-14")} />
      ))}
    </div>
  );
}

function TableRows({ rows }: { rows: number }) {
  return (
    <div className="space-y-2 py-2">
      {range(rows).map((i) => (
        <div key={i} className={cn(BLOCK, "h-8 rounded-md")} />
      ))}
    </div>
  );
}

function BoardColumns({ columns }: { columns: number }) {
  return (
    <div className="flex gap-3 overflow-hidden">
      {range(columns).map((c) => (
        <div key={c} className="w-72 shrink-0 space-y-2">
          <div className={cn(BLOCK, "h-8")} />
          {range(3).map((i) => (
            <div key={i} className={cn(BLOCK, "h-24")} />
          ))}
        </div>
      ))}
    </div>
  );
}

function GridColumns({ columns }: { columns: number }) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4",
        columns >= 3 ? "lg:grid-cols-3" : "lg:grid-cols-2",
      )}
    >
      {range(columns).map((c) => (
        <div key={c} className={cn(BLOCK, "h-[7.5rem] rounded-2xl")} />
      ))}
    </div>
  );
}

function CardsGrid({ tiles }: { tiles: number }) {
  return (
    <div className="space-y-4">
      <div
        className={cn(
          "grid gap-3",
          tiles === 3 ? "grid-cols-3" : "grid-cols-2 lg:grid-cols-4",
        )}
      >
        {range(tiles).map((i) => (
          <div key={i} className={cn(BLOCK, "h-20")} />
        ))}
      </div>
      <div className={cn(BLOCK, "h-64 rounded-2xl")} />
    </div>
  );
}

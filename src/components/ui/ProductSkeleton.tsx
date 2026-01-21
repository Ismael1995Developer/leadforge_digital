export function ProductSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden bg-white border border-zinc-200 rounded-2xl animate-pulse shadow-sm">
      <div className="w-full aspect-square bg-zinc-100"></div>
      <div className="p-5 space-y-4">
        <div className="h-3 bg-zinc-200 rounded w-1/4"></div>
        <div className="h-5 bg-zinc-200 rounded w-3/4"></div>
        <div className="h-3 bg-zinc-200 rounded w-full"></div>
        <div className="h-8 bg-zinc-200 rounded w-2/3"></div>
        <div className="h-9 bg-zinc-200 rounded"></div>
        <div className="h-9 bg-zinc-200 rounded"></div>
        <div className="space-y-2 pt-3 border-t border-zinc-200">
          <div className="h-3 bg-zinc-200 rounded w-full"></div>
          <div className="h-3 bg-zinc-200 rounded w-full"></div>
          <div className="h-3 bg-zinc-200 rounded w-3/4"></div>
        </div>
      </div>
    </div>
  );
}

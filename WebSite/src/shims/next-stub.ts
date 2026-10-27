/**
 * Stub do pacote `next` / `next/server` para o bundle Astro.
 * Evita puxar o runtime do Next quando libs de `@backend` importam tipos/helpers.
 */
export type Metadata = Record<string, unknown>;

export class NextResponse {
  body: unknown;
  status: number;
  headers: Headers;
  constructor(
    body?: unknown,
    init?: { status?: number; headers?: HeadersInit },
  ) {
    this.body = body;
    this.status = init?.status ?? 200;
    this.headers = new Headers(init?.headers);
  }
  static json(
    body: unknown,
    init?: { status?: number; headers?: HeadersInit },
  ) {
    return new NextResponse(body, init);
  }
  static redirect(url: string | URL, status = 307) {
    const res = new NextResponse(null, { status });
    res.headers.set("Location", String(url));
    return res;
  }
  static next() {
    return new NextResponse(null, { status: 200 });
  }
}

export class NextRequest extends Request {}

export function cookies() {
  return {
    get: () => undefined,
    getAll: () => [],
    set: () => {},
    delete: () => {},
    has: () => false,
  };
}

export function headers() {
  return new Headers();
}

export default {};

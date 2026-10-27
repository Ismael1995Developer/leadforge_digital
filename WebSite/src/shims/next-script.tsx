/**
 * Shim de `next/script` para Astro.
 */
import { useEffect, type ReactNode } from "react";

type Props = {
  src?: string;
  id?: string;
  strategy?: "afterInteractive" | "lazyOnload" | "beforeInteractive" | "worker";
  onLoad?: () => void;
  onError?: () => void;
  children?: ReactNode;
  dangerouslySetInnerHTML?: { __html: string };
  type?: string;
  async?: boolean;
  defer?: boolean;
};

export default function Script({
  src,
  id,
  onLoad,
  onError,
  children,
  dangerouslySetInnerHTML,
  type,
  async = true,
  defer,
}: Props) {
  useEffect(() => {
    if (!src) return;
    if (id && document.getElementById(id)) return;
    const el = document.createElement("script");
    if (id) el.id = id;
    el.src = src;
    el.async = async;
    if (defer) el.defer = true;
    if (type) el.type = type;
    if (onLoad) el.onload = () => onLoad();
    if (onError) el.onerror = () => onError();
    document.body.appendChild(el);
    return () => {
      el.remove();
    };
  }, [src, id, async, defer, type, onLoad, onError]);

  if (dangerouslySetInnerHTML) {
    return (
      <script
        id={id}
        type={type ?? "text/javascript"}
        dangerouslySetInnerHTML={dangerouslySetInnerHTML}
      />
    );
  }
  if (children) {
    return (
      <script id={id} type={type ?? "text/javascript"}>
        {children}
      </script>
    );
  }
  return null;
}

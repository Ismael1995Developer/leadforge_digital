import { useMemo } from "react";
import { cities } from "../data/cities";

export function useCityContent(slug: string) {
  const city = useMemo(() => cities.find((c) => c.slug === slug), [slug]);

  return {
    city,
    exists: !!city,
  };
}

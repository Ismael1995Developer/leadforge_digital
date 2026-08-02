"use client";

import { useEffect, useState } from "react";
import CountUp from "react-countup";

export function AnimatedNumber({ value }: { value: number }) {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return reduceMotion ? (
    value
  ) : (
    <CountUp end={value} duration={0.8} preserveValue />
  );
}

"use client";

import { useState, useEffect } from "react";

export function ConfettiDecoration() {
  const [confetti, setConfetti] = useState<
    Array<{
      left: number;
      top: number;
      duration: number;
      delay: number;
    }>
  >([]);

  useEffect(() => {
    // Gerar posições e animações no cliente
    const confettiData = Array.from({ length: 20 }, () => ({
      left: Math.random() * 100,
      top: Math.random() * 100,
      duration: 3 + Math.random() * 2,
      delay: Math.random() * 2,
    }));
    setConfetti(confettiData);
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {confetti.map((item, i) => (
        <div
          key={i}
          className="absolute w-2 h-2 bg-yellow-300 rounded-full opacity-60"
          style={{
            left: `${item.left}%`,
            top: `${item.top}%`,
            animation: `float ${item.duration}s ease-in-out infinite`,
            animationDelay: `${item.delay}s`,
          }}
        />
      ))}
    </div>
  );
}

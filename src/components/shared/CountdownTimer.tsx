"use client";

import { useEffect, useState } from "react";

interface CountdownTimerProps {
  endDate: string | Date;
  className?: string;
}

export function CountdownTimer({
  endDate,
  className = "",
}: CountdownTimerProps) {
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
  } | null>(null);

  useEffect(() => {
    const calculateTimeLeft = () => {
      const end = typeof endDate === "string" ? new Date(endDate) : endDate;
      const now = new Date();
      const difference = end.getTime() - now.getTime();

      if (difference <= 0) {
        setTimeLeft(null);
        return;
      }

      const days = Math.floor(difference / (1000 * 60 * 60 * 24));
      const hours = Math.floor(
        (difference % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60),
      );
      const minutes = Math.floor((difference % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((difference % (1000 * 60)) / 1000);

      setTimeLeft({ days, hours, minutes, seconds });
    };

    calculateTimeLeft();
    const interval = setInterval(calculateTimeLeft, 1000);

    return () => clearInterval(interval);
  }, [endDate]);

  if (!timeLeft) {
    return (
      <span className="text-sm font-bold text-red-600">Oferta Encerrada!</span>
    );
  }

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {Object.entries({
        dias: timeLeft.days,
        horas: timeLeft.hours,
        minutos: timeLeft.minutes,
        segundos: timeLeft.seconds,
      }).map(([label, value], index, array) => (
        <div key={label} className="flex items-center gap-1">
          <div className="flex flex-col items-center bg-red-600 text-white px-2.5 py-1.5 rounded-lg shadow-lg min-w-[3rem]">
            <span className="text-lg font-bold leading-tight">
              {String(value).padStart(2, "0")}
            </span>
            <span className="text-[10px] uppercase tracking-wide opacity-90">
              {label.slice(0, 3)}
            </span>
          </div>
          {index < array.length - 1 && (
            <span className="text-red-600 font-bold text-lg mx-0.5">:</span>
          )}
        </div>
      ))}
    </div>
  );
}

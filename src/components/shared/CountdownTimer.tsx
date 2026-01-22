"use client";

import { useEffect, useState } from "react";

interface CountdownTimerProps {
  endDate: string | Date;
  className?: string;
  variant?: "default" | "compact" | "large";
}

export function CountdownTimer({
  endDate,
  className = "",
  variant = "default",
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

  // Variante compacta (formato: "09 d. 01:10:36")
  if (variant === "compact") {
    return (
      <div className={`flex items-center gap-1 text-white ${className}`}>
        <span className="text-xs sm:text-sm font-bold">
          {String(timeLeft.days).padStart(2, "0")} d.
        </span>
        <span className="text-xs sm:text-sm font-bold">
          {String(timeLeft.hours).padStart(2, "0")}:
          {String(timeLeft.minutes).padStart(2, "0")}:
          {String(timeLeft.seconds).padStart(2, "0")}
        </span>
      </div>
    );
  }

  // Variante large (formato: "01 DIA 23 HOR 59 MIN 49 SEG")
  if (variant === "large") {
    const timeUnits = [
      { value: timeLeft.days, label: "DIA", plural: "DIAS" },
      { value: timeLeft.hours, label: "HOR", plural: "HOR" },
      { value: timeLeft.minutes, label: "MIN", plural: "MIN" },
      { value: timeLeft.seconds, label: "SEG", plural: "SEG" },
    ];

    return (
      <div className={`flex items-center gap-2 ${className}`}>
        {timeUnits.map((unit, index) => (
          <div key={unit.label} className="flex items-center gap-1">
            <div className="bg-red-600 text-white px-3 py-2 rounded-lg shadow-lg min-w-[4rem] text-center">
              <span className="text-xl font-bold leading-tight block">
                {String(unit.value).padStart(2, "0")}
              </span>
              <span className="text-[10px] uppercase tracking-wide opacity-90">
                {unit.value !== 1 ? unit.plural : unit.label}
              </span>
            </div>
            {index < timeUnits.length - 1 && (
              <span className="text-red-600 font-bold text-lg">:</span>
            )}
          </div>
        ))}
      </div>
    );
  }

  // Variante default (melhorada)
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {Object.entries({
        dias: timeLeft.days,
        horas: timeLeft.hours,
        minutos: timeLeft.minutes,
        segundos: timeLeft.seconds,
      }).map(([label, value], index, array) => (
        <div key={label} className="flex items-center gap-1">
          <div className="flex flex-col items-center bg-red-600 text-white px-2.5 py-1.5 rounded-lg shadow-lg min-w-[3rem] border-2 border-red-500/30">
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

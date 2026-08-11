"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface DashboardChartSection {
  title: string;
  rows: { label: string; value: number; color: string }[];
}

export default function DashboardCharts({
  sections,
}: {
  sections: DashboardChartSection[];
}) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {sections.map((section, index) => {
        const titleId = `dashboard-chart-${index}`;
        return (
          <section
            key={section.title}
            className="rounded-2xl border border-white/10 bg-white/5 p-5"
          >
            <h2 id={titleId} className="mb-4 text-sm font-semibold text-white">
              {section.title}
            </h2>
            <div className="h-64 w-full" role="img" aria-labelledby={titleId}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={section.rows}
                  layout="vertical"
                  margin={{ top: 0, right: 12, bottom: 0, left: 0 }}
                  accessibilityLayer
                >
                  <CartesianGrid
                    horizontal={false}
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <XAxis type="number" hide allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={104}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "rgba(209,233,255,0.7)", fontSize: 11 }}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(255,255,255,0.04)" }}
                    contentStyle={{
                      background: "#123a63",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: 10,
                      color: "white",
                      fontSize: 12,
                    }}
                    formatter={(value) => [Number(value), "Total"]}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} minPointSize={2}>
                    {section.rows.map((row) => (
                      <Cell key={row.label} fill={row.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        );
      })}
    </div>
  );
}

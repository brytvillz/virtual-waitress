'use client';

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

type DataPoint = { date: string; revenue: number };

function fmt(n: number) {
  if (n >= 1000) return '₦' + (n / 1000).toFixed(0) + 'k';
  return '₦' + n;
}

export default function RevenueChart({
  data,
  tickFormatter,
}: {
  data: DataPoint[];
  tickFormatter?: (d: string) => string;
}) {
  const interval = data.length > 7 ? Math.floor(data.length / 6) : 0;

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--ad-paid)" stopOpacity={0.25} />
            <stop offset="95%" stopColor="var(--ad-paid)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ad-border)" vertical={false} />
        <XAxis
          dataKey="date"
          tick={{ fill: 'var(--ad-faint)', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          interval={interval}
          tickFormatter={tickFormatter}
        />
        <YAxis
          tickFormatter={fmt}
          tick={{ fill: 'var(--ad-faint)', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={48}
        />
        <Tooltip
          contentStyle={{
            background: 'var(--ad-surface-2)',
            border: '1px solid var(--ad-border-hi)',
            borderRadius: '12px',
            padding: '10px 14px',
          }}
          labelStyle={{ color: 'var(--ad-muted)', fontSize: 12, marginBottom: 4 }}
          itemStyle={{ color: 'var(--foreground)', fontSize: 13, fontWeight: 600 }}
          formatter={(value) => [fmt(Number(value)), 'Revenue']}
          labelFormatter={tickFormatter ? (d) => tickFormatter(d) : undefined}
          cursor={{ stroke: 'var(--ad-border-hi)' }}
        />
        <Area
          type="monotone"
          dataKey="revenue"
          stroke="var(--ad-paid)"
          strokeWidth={2}
          fill="url(#revenueGrad)"
          dot={false}
          activeDot={{ r: 4, fill: 'var(--ad-paid)', strokeWidth: 0 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

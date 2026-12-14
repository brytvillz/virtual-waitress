'use client';

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';

type DataPoint = { date: string; orders: number };

export default function OrdersChart({
  data,
  tickFormatter,
}: {
  data: DataPoint[];
  tickFormatter?: (d: string) => string;
}) {
  const max = Math.max(...data.map(d => d.orders), 1);
  const interval = data.length > 7 ? Math.floor(data.length / 6) : 0;

  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barSize={20}>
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
          allowDecimals={false}
          tick={{ fill: 'var(--ad-faint)', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={28}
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
          formatter={(value) => [Number(value), 'Orders']}
          labelFormatter={tickFormatter ? (d) => tickFormatter(d) : undefined}
          cursor={{ fill: 'var(--ad-hover)' }}
        />
        <Bar dataKey="orders" radius={[6, 6, 0, 0]}>
          {data.map((entry, index) => (
            <Cell
              key={index}
              fill={entry.orders === max && entry.orders > 0 ? 'var(--ad-accent)' : 'var(--ad-accent-dim)'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

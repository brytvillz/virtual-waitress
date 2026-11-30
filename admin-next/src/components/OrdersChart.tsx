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
  // Thin axis labels for month views (~6 visible ticks).
  const interval = data.length > 7 ? Math.floor(data.length / 6) : 0;

  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barSize={20}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
        <XAxis
          dataKey="date"
          tick={{ fill: '#4a4a4a', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          interval={interval}
          tickFormatter={tickFormatter}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fill: '#4a4a4a', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={28}
        />
        <Tooltip
          contentStyle={{
            background: '#1a1a1a',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '12px',
            padding: '10px 14px',
          }}
          labelStyle={{ color: '#9a9098', fontSize: 12, marginBottom: 4 }}
          itemStyle={{ color: '#F0EDE8', fontSize: 13, fontWeight: 600 }}
          formatter={(value) => [Number(value), 'Orders']}
          labelFormatter={tickFormatter ? (d) => tickFormatter(d) : undefined}
          cursor={{ fill: 'rgba(255,255,255,0.03)' }}
        />
        <Bar dataKey="orders" radius={[6, 6, 0, 0]}>
          {data.map((entry, index) => (
            <Cell
              key={index}
              fill={entry.orders === max && entry.orders > 0 ? '#C41E3A' : 'rgba(196,30,58,0.3)'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PartyRow } from '../results';
import { pct } from '../results';

/** Votes per party, in party colours, with the count and share printed on each bar (FR-4.1). */
export function PartyBarChart({ rows, height = 280 }: { rows: PartyRow[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows.map((r) => ({ ...r, label: `${r.votes} · ${pct(r.share)}` }))} layout="vertical" margin={{ top: 4, right: 96, bottom: 4, left: 8 }} barCategoryGap={14}>
        <CartesianGrid horizontal={false} stroke="#e4e1d8" />
        <XAxis type="number" allowDecimals={false} tick={{ fill: '#4a5568', fontSize: 12 }} axisLine={false} tickLine={false} />
        <YAxis type="category" dataKey="name" width={130} tick={{ fill: '#14213d', fontSize: 14 }} axisLine={false} tickLine={false} />
        <Tooltip
          cursor={{ fill: 'rgba(20,33,61,0.05)' }}
          formatter={(v: number, _n, item) => [`${v} votes (${pct((item.payload as PartyRow).share)})`, 'Votes']}
        />
        <Bar dataKey="votes" radius={[0, 4, 4, 0]} isAnimationActive={false}>
          {rows.map((r) => (
            <Cell key={r.party} fill={r.colour} />
          ))}
          <LabelList
            dataKey="label"
            position="right"
            style={{ fill: '#14213d', fontSize: 13, fontWeight: 600 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

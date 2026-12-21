import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { PartyRow } from '../results';
import { pct } from '../results';

export function ShareDonut({ rows, centre }: { rows: PartyRow[]; centre: string }) {
  const data = rows.filter((r) => r.votes > 0);
  return (
    <div className="donut">
      <ResponsiveContainer width="100%" height={220}>
        <PieChart>
          <Pie data={data} dataKey="votes" nameKey="name" innerRadius={62} outerRadius={96} paddingAngle={2} stroke="#fff" isAnimationActive={false}>
            {data.map((r) => (
              <Cell key={r.party} fill={r.colour} />
            ))}
          </Pie>
          <Tooltip formatter={(v: number, name: string) => [`${v} votes`, name]} />
        </PieChart>
      </ResponsiveContainer>
      <span className="donut-centre">{centre}</span>
      <ul className="legend">
        {rows.map((r) => (
          <li key={r.party}>
            <span className="swatch" style={{ background: r.colour }} aria-hidden="true" />
            {r.name}
            <strong>{pct(r.share)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

'use client';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const tooltipStyles = {
  contentStyle: {
    background: '#0c1320',
    border: '1px solid rgba(150,168,198,0.2)',
    borderRadius: 10,
    fontSize: 11,
    color: '#e9eef8',
    boxShadow: '0 12px 24px -16px rgba(0,0,0,0.9)',
  },
  labelStyle: { color: '#b7c3d6', fontSize: 10.5, marginBottom: 2 },
  itemStyle: { color: '#e9eef8', fontSize: 11 },
  cursor: { fill: 'rgba(255,255,255,0.03)' },
};

const gridProps = {
  stroke: 'rgba(150,168,198,0.09)',
  strokeDasharray: '3 5',
  vertical: false,
} as const;

const tickStyle = { fill: '#67748a', fontSize: 10 };

export type ActivityPoint = { day: string; questions: number; validated: number };
export type StatusPoint = { status: string; count: number };
export type RecoveryPoint = { run: string; attempts: number };

export function ActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div className="chart-frame" role="img" aria-label="Questions asked per day for the latest runs">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -22 }}>
          <defs>
            <linearGradient id="questionsFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#708cff" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#708cff" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="validatedFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3ddcae" stopOpacity={0.28} />
              <stop offset="100%" stopColor="#3ddcae" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="day" tick={tickStyle} tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} tick={tickStyle} tickLine={false} axisLine={false} width={36} />
          <Tooltip {...tooltipStyles} />
          <Area
            type="monotone"
            dataKey="questions"
            name="Questions"
            stroke="#8ea5ff"
            strokeWidth={1.8}
            fill="url(#questionsFill)"
          />
          <Area
            type="monotone"
            dataKey="validated"
            name="Validated answers"
            stroke="#3ddcae"
            strokeWidth={1.6}
            fill="url(#validatedFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function StatusChart({ data }: { data: StatusPoint[] }) {
  return (
    <div className="chart-frame" role="img" aria-label="Recorded run outcomes by status">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 4 }}>
          <CartesianGrid {...gridProps} horizontal={false} vertical />
          <XAxis type="number" allowDecimals={false} tick={tickStyle} tickLine={false} axisLine={false} />
          <YAxis
            type="category"
            dataKey="status"
            width={132}
            tick={tickStyle}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip {...tooltipStyles} />
          <Bar dataKey="count" name="Runs" fill="#708cff" radius={[0, 4, 4, 0]} barSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RecoveryChart({ data }: { data: RecoveryPoint[] }) {
  return (
    <div className="chart-frame" role="img" aria-label="Recovery attempts per recent run">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -26 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="run" tick={tickStyle} tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} tick={tickStyle} tickLine={false} axisLine={false} width={36} />
          <Tooltip {...tooltipStyles} />
          <Line
            type="monotone"
            dataKey="attempts"
            name="Recovery attempts"
            stroke="#f0b34e"
            strokeWidth={1.8}
            dot={{ r: 2.5, fill: '#f0b34e', strokeWidth: 0 }}
            activeDot={{ r: 4 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

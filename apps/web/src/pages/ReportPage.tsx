import { useState } from "react";
import { useReport } from "../api/queries";
import {
  PRIORITIES,
  PRIORITY_LABEL,
  type ProjectReport,
  STATUSES,
  STATUS_LABEL,
} from "../api/types";
import { ErrorNotice, Spinner } from "../components/ui";
import { formatDate, formatHours } from "../lib/format";
import { useProjectContext } from "./project-context";

export function ReportPage() {
  const { project } = useProjectContext();
  const { data: report, error, isPending, refetch } = useReport(project.id);

  if (isPending) return <Spinner />;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;

  const { totals, cycleTime } = report;
  return (
    <div className="report">
      <section className="stat-grid" aria-label="Project totals">
        <Stat
          value={`${totals.progress}%`}
          label="Complete"
          detail={`${totals.done} of ${totals.total} tasks`}
        />
        <Stat value={totals.open} label="Open tasks" />
        <Stat
          value={totals.overdue}
          label="Overdue"
          tone={totals.overdue > 0 ? "danger" : undefined}
          detail={totals.overdue > 0 ? "Past their due date" : "Nothing late"}
        />
        <Stat
          value={formatHours(cycleTime.medianHours)}
          label="Median cycle time"
          detail={`${cycleTime.samples} tasks · last ${cycleTime.windowDays} days`}
        />
      </section>

      <div className="report-grid">
        <section className="panel" aria-labelledby="throughput-title">
          <h2 id="throughput-title">Completed per week</h2>
          <p className="muted small">
            Tasks moved to Done, last {report.throughput.length} weeks (UTC)
          </p>
          <ThroughputChart data={report.throughput} />
          <DataTable
            caption="Completed tasks per week"
            headers={["Week of", "Completed"]}
            rows={report.throughput.map((w) => [formatDate(w.week), w.completed])}
          />
        </section>

        <section className="panel" aria-labelledby="status-title">
          <h2 id="status-title">Tasks by status</h2>
          <BarList
            items={STATUSES.map((s) => ({ label: STATUS_LABEL[s], value: report.byStatus[s] }))}
          />
          <h2 id="priority-title" className="spaced">
            Open tasks by priority
          </h2>
          <BarList
            items={[...PRIORITIES].reverse().map((p) => ({
              label: PRIORITY_LABEL[p],
              value: report.openByPriority[p],
            }))}
          />
        </section>

        <section className="panel report-wide" aria-labelledby="workload-title">
          <h2 id="workload-title">Workload</h2>
          <Workload data={report.workload} />
        </section>
      </div>
      <p className="muted small">Generated {new Date(report.generatedAt).toLocaleString()}</p>
    </div>
  );
}

function Stat({
  value,
  label,
  detail,
  tone,
}: {
  value: string | number;
  label: string;
  detail?: string;
  tone?: "danger";
}) {
  return (
    <div className={`stat-tile ${tone ?? ""}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

/** Single-series column chart (SVG) with a per-column hover/focus tooltip. */
export function ThroughputChart({ data }: { data: ProjectReport["throughput"] }) {
  const [active, setActive] = useState<number | null>(null);
  const width = 560;
  const height = 200;
  const pad = { top: 16, right: 8, bottom: 28, left: 32 };
  const max = Math.max(4, ...data.map((d) => d.completed));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const band = plotW / data.length;
  const barW = Math.min(24, band * 0.6);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  const ticks = [0, step, step * 2, step * 3, top];
  const activeWeek = active === null ? undefined : data[active];

  return (
    <div className="chart" onMouseLeave={() => setActive(null)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Completed tasks per week: ${data.map((d) => d.completed).join(", ")}`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(t)}
              y2={y(t)}
              className={t === 0 ? "axis-line" : "grid-line"}
            />
            <text x={pad.left - 6} y={y(t) + 4} className="axis-text" textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.left + band * i + band / 2;
          const h = y(0) - y(d.completed);
          const r = Math.min(4, h);
          const x0 = cx - barW / 2;
          const x1 = cx + barW / 2;
          const yTop = y(d.completed);
          // Rounded data end (top), square at the baseline.
          const path =
            h <= 0
              ? ""
              : `M${x0},${y(0)} V${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} H${x1 - r} Q${x1},${yTop} ${x1},${yTop + r} V${y(0)} Z`;
          return (
            <g key={d.week}>
              {path && <path d={path} className={active === i ? "bar bar-active" : "bar"} />}
              <text x={cx} y={height - 8} className="axis-text" textAnchor="middle">
                {i % 2 === data.length % 2 || i === data.length - 1
                  ? new Date(`${d.week}T00:00:00Z`).toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    })
                  : ""}
              </text>
              {/* Hit target: the whole band, taller than the mark. */}
              <rect
                x={pad.left + band * i}
                y={pad.top}
                width={band}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`Week of ${formatDate(d.week)}: ${d.completed} completed`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              />
            </g>
          );
        })}
      </svg>
      {activeWeek && active !== null && (
        <div
          className="tooltip"
          style={{ left: `${((pad.left + band * active + band / 2) / width) * 100}%` }}
          role="status"
        >
          <strong>{activeWeek.completed}</strong> completed
          <span className="muted small">Week of {formatDate(activeWeek.week)}</span>
        </div>
      )}
    </div>
  );
}

/** Labelled horizontal bars for one measure across a few categories. */
function BarList({ items }: { items: { label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="bar-list">
      {items.map((item) => (
        <li key={item.label}>
          <span className="bar-label">{item.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(item.value / max) * 100}%` }} />
          </span>
          <span className="bar-value">{item.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Workload({ data }: { data: ProjectReport["workload"] }) {
  if (data.length === 0) return <p className="empty">No tasks yet.</p>;
  const max = Math.max(1, ...data.map((d) => d.open + d.done));
  return (
    <>
      <div className="legend" aria-hidden="true">
        <span>
          <i className="swatch swatch-open" /> Open
        </span>
        <span>
          <i className="swatch swatch-done" /> Done
        </span>
      </div>
      <ul className="bar-list workload">
        {data.map((row) => {
          const name = row.assignee?.name ?? "Unassigned";
          return (
            <li
              key={row.assignee?.id ?? "unassigned"}
              aria-label={`${name}: ${row.open} open, ${row.done} done`}
            >
              <span className="bar-label">{name}</span>
              <span className="bar-track stacked">
                {row.open > 0 && (
                  <span
                    className="bar-fill"
                    style={{ width: `${(row.open / max) * 100}%` }}
                    title={`${row.open} open`}
                  />
                )}
                {row.done > 0 && (
                  <span
                    className="bar-fill bar-fill-done"
                    style={{ width: `${(row.done / max) * 100}%` }}
                    title={`${row.done} done`}
                  />
                )}
              </span>
              <span className="bar-value">
                {row.open} open · {row.done} done
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function DataTable({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: (string | number)[][];
}) {
  return (
    <details className="data-table">
      <summary>View as table</summary>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row[0])}>
              {row.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

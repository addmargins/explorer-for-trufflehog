import { useId, useState } from "react";
import type { TimelineBucket } from "../lib/summary.ts";
import { verificationLabels, verificationOrder } from "../lib/enums.ts";
import { formatDay, formatDayRange, formatNumber, statusColors } from "./common.tsx";

export interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
}

const pickProps = (
  selected: ReadonlyArray<string>,
  key: string,
  count: number,
  onPick: (key: string) => void,
) => {
  const picked = selected.includes(key);
  const dimmed = !picked && selected.length > 0;
  const blocked = !picked && count === 0;
  const classes = ["row", picked && "current", dimmed && "dim", count === 0 && "zero"];
  let title = "Click to add to the filter";
  if (picked) {
    title = "Click to remove this filter";
  } else if (blocked) {
    title = "No findings with this value under the other filters";
  }
  return {
    "aria-disabled": blocked || undefined,
    "aria-pressed": picked,
    className: classes.filter(Boolean).join(" "),
    onClick: blocked ? undefined : () => onPick(key),
    title,
  };
};

export const Donut = ({
  onPick,
  selected,
  slices,
}: {
  slices: ReadonlyArray<Slice>;
  selected: ReadonlyArray<string>;
  onPick: (key: string) => void;
}) => {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const picking = selected.length > 0;
  const shown = picking
    ? slices
        .filter((slice) => selected.includes(slice.key))
        .reduce((sum, slice) => sum + slice.value, 0)
    : total;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const lengths = slices.map((slice) => (total === 0 ? 0 : (slice.value / total) * circumference));
  const offsets = lengths.map((_, index) =>
    lengths.slice(0, index).reduce((sum, value) => sum + value, 0),
  );
  return (
    <div className="donut">
      <svg aria-hidden="true" viewBox="0 0 110 110">
        <circle className="donut-track" cx="55" cy="55" r={radius} />
        {slices.map((slice, index) => {
          const length = lengths[index] ?? 0;
          const dash = `${length} ${circumference - length}`;
          return (
            <circle
              className={`donut-slice ${picking && !selected.includes(slice.key) ? "dim" : ""}`}
              cx="55"
              cy="55"
              key={slice.key}
              onClick={() => onPick(slice.key)}
              r={radius}
              stroke={slice.color}
              strokeDasharray={dash}
              strokeDashoffset={-(offsets[index] ?? 0)}
            />
          );
        })}
        <text className="donut-total" x="55" y="53">
          {formatNumber(shown)}
        </text>
        <text className="donut-caption" x="55" y="68">
          {picking ? "selected" : "findings"}
        </text>
      </svg>
      <ul className="picks">
        {slices.map((slice) => (
          <li key={slice.key}>
            <button {...pickProps(selected, slice.key, slice.value, onPick)} type="button">
              <span aria-hidden="true" className="check">
                ✓
              </span>
              <span className="swatch" style={{ background: slice.color }} />
              <span className="legend-label">{slice.label}</span>
              <span className="pick-value">{formatNumber(slice.value)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const BarList = ({
  empty = "No data",
  items,
  more,
  onPick,
  selected,
}: {
  items: ReadonlyArray<[string, number]>;
  selected: ReadonlyArray<string>;
  onPick: (value: string) => void;
  empty?: string;
  more?: { label: string; description: string; onClick: (button: HTMLElement) => void };
}) => {
  const descriptionId = useId();
  const max = Math.max(1, ...items.map(([, count]) => count));
  if (items.length === 0) {
    return <p className="empty">{empty}</p>;
  }
  return (
    <>
      <ul className="picks">
        {items.map(([value, count]) => (
          <li key={value}>
            <button {...pickProps(selected, value, count, onPick)} type="button">
              <span aria-hidden="true" className="check">
                ✓
              </span>
              <span className="bar-label" title={value}>
                {value || "(empty)"}
              </span>
              <span className="bar-track">
                <span className="bar-fill" style={{ width: `${(count / max) * 100}%` }} />
              </span>
              <span className="pick-value">{formatNumber(count)}</span>
            </button>
          </li>
        ))}
      </ul>
      {more ? (
        <div className="picks-more">
          <button
            aria-describedby={descriptionId}
            className="link-button"
            onClick={(event) => more.onClick(event.currentTarget)}
            type="button"
          >
            {more.label}
          </button>
          <span className="visually-hidden" id={descriptionId}>
            {more.description}
          </span>
        </div>
      ) : null}
    </>
  );
};

const order = verificationOrder;
const total = (bucket: TimelineBucket) =>
  order.reduce((sum, status) => sum + bucket.counts[status], 0);

const bucketLabel = (bucket: TimelineBucket, unit: string) =>
  unit === "day" ? formatDay(bucket.start) : formatDayRange(bucket.start, bucket.end);

const columnSize = (unit: string, step: number) =>
  step === 1 ? `1 ${unit}` : `${formatNumber(step)} ${unit}s`;

export const Timeline = ({
  buckets,
  earlier,
  fullRange,
  later,
  onFullRange,
  onRange,
  span,
  step,
  undated,
  unit,
}: {
  buckets: ReadonlyArray<TimelineBucket>;
  span: readonly [number, number] | null;
  unit: string;
  step: number;
  undated: number;
  earlier: number;
  later: number;
  fullRange: boolean;
  onFullRange: (fullRange: boolean) => void;
  onRange: (start: number, end: number) => void;
}) => {
  const outside = [
    earlier > 0 ? `${formatNumber(earlier)} earlier` : "",
    later > 0 ? `${formatNumber(later)} later` : "",
  ].filter((part) => part !== "");
  const [hoverStart, setHoverStart] = useState<number | null>(null);
  const hover = buckets.find((bucket) => bucket.start === hoverStart);
  const max = Math.max(1, ...buckets.map(total));
  const width = 1000;
  const height = 120;
  const barWidth = buckets.length === 0 ? 0 : width / buckets.length;
  return (
    <div className="timeline">
      <div className="timeline-meta">
        <span>
          {span === null
            ? "No findings with a timestamp"
            : `${formatDayRange(span[0], span[1])} · 1 column = ${columnSize(unit, step)}`}
          {undated > 0 ? ` · ${formatNumber(undated)} without a timestamp` : ""}
          {outside.length > 0
            ? ` · ${outside.join(" and ")} ${earlier + later === 1 ? "finding" : "findings"} not shown`
            : ""}
          {fullRange || outside.length > 0 ? (
            <>
              {" · "}
              <button className="link-button" onClick={() => onFullRange(!fullRange)} type="button">
                {fullRange ? "Hide outliers" : "Show full range"}
              </button>
            </>
          ) : null}
        </span>
        {span === null ? null : (
          <span className="timeline-hover">
            {hover
              ? `${bucketLabel(hover, unit)}: ${order.map((status) => `${formatNumber(hover.counts[status])} ${verificationLabels[status]}`).join(", ")}`
              : "Click a column to filter to its dates, or use the Timestamp filter"}
          </span>
        )}
      </div>
      <svg
        aria-label={`Findings over time: ${buckets
          .filter((bucket) => total(bucket) > 0)
          .map((bucket) => `${bucketLabel(bucket, unit)} ${formatNumber(total(bucket))}`)
          .join(", ")}`}
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        {buckets.map((bucket, index) => {
          let y = height;
          const empty = total(bucket) === 0;
          return (
            <g
              className={`timeline-column ${empty ? "empty" : ""}`}
              key={bucket.start}
              onClick={empty ? undefined : () => onRange(bucket.start, bucket.end)}
              onMouseEnter={() => setHoverStart(bucket.start)}
              onMouseLeave={() => setHoverStart(null)}
            >
              <rect
                className="timeline-hit"
                height={height}
                width={barWidth}
                x={index * barWidth}
                y={0}
              />
              {order.map((status) => {
                const barHeight = (bucket.counts[status] / max) * (height - 4);
                y -= barHeight;
                return (
                  <rect
                    fill={statusColors[status]}
                    height={barHeight}
                    key={status}
                    width={Math.max(1, barWidth - 1)}
                    x={index * barWidth}
                    y={y}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

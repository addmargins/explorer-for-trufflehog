import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { verificationHelp, verificationLabels } from "../lib/enums.ts";
import { dayParts, formatRange } from "../lib/dates.ts";
import type { VerificationStatus } from "../lib/types.ts";

export const formatDate = (time: number | null): string =>
  time === null
    ? "—"
    : new Date(time).toLocaleString(undefined, { ...dayParts, hour: "numeric", minute: "2-digit" });

export const formatDay = (time: number | null): string =>
  time === null ? "—" : new Date(time).toLocaleDateString(undefined, dayParts);

const yearOf = (time: number) => new Date(time).getFullYear();

/** "May 3 – 9" in the current year, "Dec 28, 2025 – Jan 3, 2026" otherwise. */
export const formatDayRange = (start: number, end: number): string => {
  const thisYear = yearOf(start) === yearOf(end) && yearOf(end) === new Date().getFullYear();
  return formatRange(
    undefined,
    thisYear ? { day: "numeric", month: "short" } : dayParts,
    start,
    end,
  );
};

const utcIso = (time: number) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");

export const DateTime = ({ time }: { time: number | null }) =>
  time === null ? (
    <span className="muted">—</span>
  ) : (
    <time dateTime={utcIso(time)} title={`${utcIso(time)} (UTC)`}>
      {formatDate(time)}
    </time>
  );

export const formatNumber = (value: number): string => value.toLocaleString();

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

export const percent = (part: number, total: number): string =>
  total === 0 ? "0%" : `${Math.round((part / total) * 100)}%`;

export const VerificationBadge = ({
  status,
  wasVerified = false,
}: {
  status: VerificationStatus;
  wasVerified?: boolean;
}) => (
  <span
    className={`badge check-${status}`}
    title={
      wasVerified && status !== "verified"
        ? `${verificationHelp[status]} Verified in an older upload.`
        : verificationHelp[status]
    }
  >
    {verificationLabels[status]}
    {wasVerified && status !== "verified" ? " · was verified" : ""}
  </span>
);

export const Panel = ({
  actions,
  children,
  className = "",
  title,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <section className={`panel ${className}`}>
    <header className="panel-header">
      <h2 title={typeof title === "string" ? title : undefined}>{title}</h2>
      {actions ? <div className="panel-actions">{actions}</div> : null}
    </header>
    <div className="panel-body">{children}</div>
  </section>
);

export const ExternalLink = ({ children, href }: { href: string; children: ReactNode }) =>
  href === "" ? (
    <>{children}</>
  ) : (
    <a href={href} referrerPolicy="no-referrer" rel="noopener noreferrer" target="_blank">
      {children}
    </a>
  );

export const verificationOrder = ["verified", "unknown", "unverified", "not_checked"] as const;

export const statusColors: Record<VerificationStatus, string> = {
  not_checked: "#4a5561",
  unknown: "var(--amber)",
  verified: "var(--red)",
  unverified: "var(--slate)",
};

export const keepFocus = (event: MouseEvent<HTMLElement>) => {
  const container = event.currentTarget;
  const clicked = (event.target as Element).closest("button");
  if (!clicked) {
    return;
  }
  const before = [...container.querySelectorAll("button")];
  const index = before.indexOf(clicked);
  // Chrome keeps a disabled button as activeElement until the next focus change.
  setTimeout(() => {
    const focused = document.activeElement;
    if (focused !== document.body && !focused?.matches(":disabled")) {
      return;
    }
    const distance = (button: HTMLButtonElement) => Math.abs(before.indexOf(button) - index);
    const nearestEnabled = before
      .filter((button) => button.isConnected && !button.disabled)
      .toSorted((a, b) => distance(a) - distance(b));
    const popoverTrigger = container
      .closest(".popover")
      ?.querySelector<HTMLElement>(".popover-button");
    (nearestEnabled[0] ?? popoverTrigger)?.focus();
  }, 0);
};

// aria-disabled, not disabled: the button keeps focus and screen readers still read the reason.
export const Button = ({
  disabledReason,
  onClick,
  title,
  ...props
}: ComponentProps<"button"> & { disabledReason?: string | false }) => (
  <button
    {...props}
    aria-disabled={disabledReason ? true : undefined}
    onClick={disabledReason ? undefined : onClick}
    title={disabledReason || title}
    type="button"
  />
);

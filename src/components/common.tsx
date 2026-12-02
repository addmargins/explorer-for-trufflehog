import type { ReactNode } from "react";
import { reviewLabels, verificationHelp, verificationLabels } from "../lib/enums.ts";
import type { ReviewStatus, VerificationStatus } from "../lib/types.ts";

export const formatDate = (time: number | null): string =>
  time === null
    ? "—"
    : new Date(time).toLocaleString(undefined, {
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
        year: "numeric",
      });

export const formatDay = (time: number | null): string =>
  time === null
    ? "—"
    : new Date(time).toLocaleDateString(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });

export const formatNumber = (value: number): string => value.toLocaleString();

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

export const ReviewBadge = ({ status }: { status: ReviewStatus }) => (
  <span className={`badge triage-${status}`}>{reviewLabels[status]}</span>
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
      <h2>{title}</h2>
      {actions ? <div className="panel-actions">{actions}</div> : null}
    </header>
    <div className="panel-body">{children}</div>
  </section>
);

/** External links open in a new tab with no opener and no referrer. */
export const ExternalLink = ({ children, href }: { href: string; children: ReactNode }) =>
  href === "" ? (
    <>{children}</>
  ) : (
    <a href={href} referrerPolicy="no-referrer" rel="noopener noreferrer" target="_blank">
      {children}
    </a>
  );

export const statusColors: Record<VerificationStatus, string> = {
  not_checked: "#4a5561",
  unknown: "var(--amber)",
  verified: "var(--red)",
  unverified: "var(--slate)",
};

export const reviewColors: Record<ReviewStatus, string> = {
  confirmed: "var(--orange)",
  open: "var(--blue)",
  rejected: "var(--muted)",
  revoked: "var(--green)",
};

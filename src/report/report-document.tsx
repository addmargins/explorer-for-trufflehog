import {
  Document,
  type DocumentProps,
  Font,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import type { ReactElement, ReactNode } from "react";
import { verificationLabels } from "../lib/enums.ts";
import type { VerificationStatus } from "../lib/types.ts";
import cjk from "./fonts/report-cjk.woff2?inline";
import bold from "./fonts/report-sans-bold.woff2?inline";
import regular from "./fonts/report-sans-regular.woff2?inline";
import type { ReportCredential, ReportData, ReportRow, ReportSection } from "./report-data.ts";

// SIL OFL 1.1 subsets from scripts/build-pdf-fonts.py: Report Sans (from Pretendard) for Latin,
// Greek, Cyrillic and common Hangul; Report CJK (from Noto Sans CJK, regular only) for common
// Han and kana. Data URLs, because the CSP blocks every network request.
export const fontFamilies = ["Report Sans", "Report CJK"];
Font.register({
  family: "Report Sans",
  fonts: [
    { fontWeight: 400, src: regular },
    { fontWeight: 700, src: bold },
  ],
});
Font.register({ family: "Report CJK", src: cjk });
// No English hyphenation: it splits detector names oddly. The narrowest column fits about 12
// characters.
const maxUnbrokenRun = 12;
Font.registerHyphenationCallback((word) =>
  word
    .split(/(?<=[/@_-])/)
    .flatMap((part) => (part.length > maxUnbrokenRun ? (part.match(/.{1,8}/gsu) ?? []) : [part]))
    .map((string) => ({ hyphen: null, string })),
);

const ink = "#1b1f24";
const muted = "#5b6570";
const rule = "#d8dde3";

export const printColors: Record<VerificationStatus, string> = {
  not_checked: "#e3e7ec",
  unknown: "#c98a00",
  unverified: "#9aa3ad",
  verified: "#b3261e",
};

const styles = StyleSheet.create({
  barLabel: { width: 120 },
  barTrack: { backgroundColor: "#eef1f4", flexGrow: 1, height: 8, marginHorizontal: 6 },
  cell: { paddingHorizontal: 3, paddingVertical: 3 },
  footer: {
    borderTopColor: rule,
    borderTopWidth: 0.5,
    color: muted,
    flexDirection: "row",
    fontSize: 7,
    justifyContent: "space-between",
    left: 36,
    paddingTop: 4,
    position: "absolute",
    right: 36,
    // A4 is 842pt tall. `bottom` is not honoured for fixed elements, so place it from the top.
    top: 812,
  },
  h1: { fontSize: 20, fontWeight: 700, lineHeight: 1.25, marginBottom: 2 },
  h2: { fontSize: 12, fontWeight: 700, lineHeight: 1.3, marginBottom: 6, marginTop: 14 },
  header: {
    color: muted,
    flexDirection: "row",
    fontSize: 7,
    justifyContent: "space-between",
    left: 36,
    position: "absolute",
    right: 36,
    top: 18,
  },
  kpi: {
    borderColor: rule,
    borderTopWidth: 3,
    borderWidth: 0.5,
    flex: 1,
    padding: 8,
  },
  kpiDetail: { color: muted, fontSize: 7.5, marginTop: 2 },
  kpiLabel: { color: muted, fontSize: 7.5, fontWeight: 700, textTransform: "uppercase" },
  kpiValue: { fontSize: 22, fontWeight: 700, lineHeight: 1.2, marginTop: 4 },
  meta: { flexDirection: "row", flexWrap: "wrap", marginTop: 10 },
  metaItem: { marginBottom: 6, width: "50%" },
  metaLabel: { color: muted, fontSize: 7.5 },
  muted: { color: muted },
  notice: {
    borderLeftWidth: 3,
    marginTop: 10,
    padding: 8,
  },
  page: {
    color: ink,
    fontFamily: fontFamilies,
    fontSize: 9,
    lineHeight: 1.35,
    paddingBottom: 48,
    paddingHorizontal: 36,
    paddingTop: 40,
  },
  row: { borderBottomColor: rule, borderBottomWidth: 0.5, flexDirection: "row" },
  small: { color: muted, fontSize: 7.5 },
  tableHead: {
    backgroundColor: "#f3f5f7",
    color: muted,
    flexDirection: "row",
    fontSize: 7.5,
    fontWeight: 700,
  },
});

const number = (value: number) => value.toLocaleString("en-US");

const day = (time: number | null) =>
  time === null
    ? "—"
    : new Date(time).toLocaleDateString("en-US", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });

const stamp = (time: number) =>
  new Date(time).toLocaleString("en-US", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    timeZoneName: "short",
    year: "numeric",
  });

const percentOf = (part: number, total: number) =>
  total === 0 ? "0%" : `${Math.round((part / total) * 100)}%`;

const Chrome = ({ data }: { data: ReportData }) => (
  <>
    <View fixed style={styles.header}>
      <Text>TruffleHog Explorer · Secret exposure report</Text>
      <Text>Scope: {data.scope}</Text>
    </View>
    <View fixed style={styles.footer}>
      <Text>Confidential · contains no secret values · generated {stamp(data.generatedAt)}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  </>
);

interface Column<T> {
  title: string;
  width: number | string;
  align?: "left" | "right";
  value: (row: T) => ReactNode;
}

const Cell = <T,>({ column, row }: { column: Column<T>; row: T }) => {
  const value = column.value(row);
  return (
    <View
      style={[
        styles.cell,
        { alignItems: column.align === "right" ? "flex-end" : "flex-start", width: column.width },
      ]}
    >
      {typeof value === "string" ? <Text>{value}</Text> : value}
    </View>
  );
};

const Table = <T,>({
  columns,
  more,
  rows,
}: {
  columns: Array<Column<T>>;
  rows: ReadonlyArray<T>;
  more?: string;
}) => (
  <View>
    <View style={styles.tableHead} wrap={false}>
      {columns.map((column) => (
        <Text
          key={column.title}
          style={[styles.cell, { textAlign: column.align ?? "left", width: column.width }]}
        >
          {column.title}
        </Text>
      ))}
    </View>
    {rows.map((row, index) => (
      // Rows have no stable id of their own; the order is fixed for one render.
      <View key={index} style={styles.row} wrap={false}>
        {columns.map((column) => (
          <Cell column={column} key={column.title} row={row} />
        ))}
      </View>
    ))}
    {rows.length === 0 ? <Text style={[styles.small, { marginTop: 4 }]}>None.</Text> : null}
    {more ? <Text style={[styles.small, { marginTop: 4 }]}>{more}</Text> : null}
  </View>
);

const Swatch = ({ color }: { color: string }) => (
  <View
    style={{
      backgroundColor: color,
      borderColor: "#c4cad1",
      borderWidth: 0.5,
      height: 7,
      marginRight: 4,
      width: 7,
    }}
  />
);

const StatusText = ({ status }: { status: VerificationStatus }) => (
  <View style={{ alignItems: "center", flexDirection: "row" }}>
    <Swatch color={printColors[status]} />
    <Text>{verificationLabels[status]}</Text>
  </View>
);

/** A 100% stacked bar with every number printed, so it reads in grayscale too. */
const StackedBar = ({ parts }: { parts: Array<[label: string, value: number, color: string]> }) => {
  const total = parts.reduce((sum, [, value]) => sum + value, 0);
  return (
    <View>
      <View style={{ flexDirection: "row", height: 12 }}>
        {parts
          .filter(([, value]) => value > 0)
          .map(([label, value, color]) => (
            <View key={label} style={{ backgroundColor: color, flexGrow: value }} />
          ))}
        {total === 0 ? <View style={{ backgroundColor: "#eef1f4", flexGrow: 1 }} /> : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 4 }}>
        {parts.map(([label, value, color]) => (
          <View key={label} style={{ alignItems: "center", flexDirection: "row", marginRight: 12 }}>
            <Swatch color={color} />
            <Text>
              {label} <Text style={{ fontWeight: 700 }}>{number(value)}</Text>{" "}
              <Text style={styles.muted}>({percentOf(value, total)})</Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const BarList = ({ items, more }: { items: Array<[string, number]>; more?: string }) => {
  const max = Math.max(1, ...items.map(([, count]) => count));
  return (
    <View>
      {items.map(([label, count]) => (
        <View
          key={label}
          style={{ alignItems: "center", flexDirection: "row", marginBottom: 3 }}
          wrap={false}
        >
          <Text style={styles.barLabel}>{label || "(none)"}</Text>
          <View style={styles.barTrack}>
            <View
              style={{ backgroundColor: "#4f6d8a", height: 8, width: `${(count / max) * 100}%` }}
            />
          </View>
          <Text style={{ textAlign: "right", width: 34 }}>{number(count)}</Text>
        </View>
      ))}
      {more ? <Text style={styles.small}>{more}</Text> : null}
    </View>
  );
};

interface Kpi {
  label: string;
  value: string;
  detail: string;
  color: string;
}

const kpisOf = (data: ReportData): Array<Kpi> => {
  const { credentials, hasVerification } = data;
  const verdict = (count: number) => (hasVerification ? number(count) : "—");
  const noData = "no verification results in these files";
  return [
    {
      color: printColors.verified,
      detail: hasVerification ? "credentials TruffleHog confirmed live: rotate first" : noData,
      label: "Verified",
      value: verdict(credentials.verified),
    },
    {
      color: printColors.unknown,
      detail: hasVerification ? "verification failed with an error: check by hand" : noData,
      label: "Unknown",
      value: verdict(credentials.unknown),
    },
    {
      color: "#7a4b9a",
      detail: hasVerification ? "live credentials found in more than one repository" : noData,
      label: "Verified in 2+ repositories",
      value: verdict(credentials.spreadVerified),
    },
    {
      color: "#1f6fb2",
      detail: `distinct secrets in ${number(data.totals.total)} findings`,
      label: "Credentials",
      value: number(credentials.total),
    },
  ];
};

const Kpis = ({ data }: { data: ReportData }) => (
  <View style={{ flexDirection: "row", gap: 6, marginTop: 14 }}>
    {kpisOf(data).map((kpi) => (
      <View key={kpi.label} style={[styles.kpi, { borderTopColor: kpi.color }]}>
        <Text style={styles.kpiLabel}>{kpi.label}</Text>
        <Text style={styles.kpiValue}>{kpi.value}</Text>
        <Text style={styles.kpiDetail}>{kpi.detail}</Text>
      </View>
    ))}
  </View>
);

const MetaItem = ({ label, children }: { label: string; children: ReactNode }) => (
  <View style={styles.metaItem}>
    <Text style={styles.metaLabel}>{label}</Text>
    <Text>{children}</Text>
  </View>
);

const Notices = ({ data }: { data: ReportData }) => {
  const unchecked = data.files.filter((file) => file.notChecked);
  return (
    <>
      {data.filtered ? (
        <View
          style={[
            styles.notice,
            { backgroundColor: "#fdf0ef", borderLeftColor: printColors.verified },
          ]}
        >
          <Text style={{ fontWeight: 700 }}>
            Filtered view: these totals are not the full scan.
          </Text>
          {data.filters.map((filter) => (
            <Text key={filter}>• {filter}</Text>
          ))}
        </View>
      ) : null}
      {unchecked.length > 0 ? (
        <View style={[styles.notice, { backgroundColor: "#f3f5f7", borderLeftColor: "#9aa3ad" }]}>
          <Text>
            <Text style={{ fontWeight: 700 }}>
              {unchecked.length === 1 ? "1 file was" : `${unchecked.length} files were`} scanned
              without verification
            </Text>{" "}
            ({unchecked.map((file) => file.name).join(", ")}). Their findings are Not checked:
            nobody tested whether those secrets work, so live counts are a lower bound.
          </Text>
        </View>
      ) : null}
    </>
  );
};

const riskWords: Record<VerificationStatus, string> = {
  not_checked: "Not checked",
  unknown: "Unchecked (verification error)",
  unverified: "Unverified",
  verified: "Live",
};

const riskLine = (row: ReportCredential) => {
  const source = /^\((.+)\)$/.exec(row.org)?.[1];
  const where =
    source && row.repository ? `${source} ${row.repository}` : row.repository || row.org;
  const others = row.repositories - 1;
  return `${riskWords[row.verification]} ${row.detector} credential in ${where}${others > 0 ? ` and ${number(others)} other ${others === 1 ? "repository" : "repositories"}` : ""}`;
};

const TopRisks = ({ data }: { data: ReportData }) => (
  <View>
    {data.topRisks.map((row) => (
      <View key={row.id} style={[styles.row, { paddingVertical: 3 }]} wrap={false}>
        <Text style={{ fontFamily: "Courier", width: 44 }}>{row.id}</Text>
        <View style={{ alignItems: "center", flexDirection: "row", flex: 1 }}>
          <Swatch color={printColors[row.verification]} />
          <Text style={{ flex: 1 }}>{riskLine(row)}</Text>
        </View>
        <Text style={[styles.muted, { textAlign: "right", width: 90 }]}>
          since {day(row.firstSeen)}
        </Text>
      </View>
    ))}
    {data.topRisks.length === 0 ? <Text>None.</Text> : null}
    {data.moreRisks > 0 ? (
      <Text style={[styles.small, { marginTop: 4 }]}>
        …and {number(data.moreRisks)} more. Appendix C lists them by organization.
      </Text>
    ) : null}
  </View>
);

const orgSummaryColumns: Array<Column<ReportRow>> = [
  { title: "Organization", value: (row) => row.label, width: "40%" },
  {
    align: "right",
    title: "Verified",
    value: (row) => (
      <Text style={row.totals.verified > 0 ? { color: printColors.verified, fontWeight: 700 } : {}}>
        {number(row.totals.verified)}
      </Text>
    ),
    width: "15%",
  },
  { align: "right", title: "Unknown", value: (row) => number(row.totals.unknown), width: "15%" },
  {
    align: "right",
    title: "Credentials",
    value: (row) => number(row.totals.credentials),
    width: "15%",
  },
  { align: "right", title: "Findings", value: (row) => number(row.totals.total), width: "15%" },
];

const SummaryPage = ({ data }: { data: ReportData }) => (
  <Page size="A4" style={styles.page}>
    <Chrome data={data} />
    <Text style={styles.h1}>Secret exposure: executive summary</Text>
    <Text style={[styles.muted, { fontSize: 11 }]}>
      {data.scope} · {stamp(data.generatedAt)}
    </Text>
    <Notices data={data} />
    <Kpis data={data} />
    <Text style={styles.h2}>Summary</Text>
    {data.takeaways.map((line) => (
      <Text key={line} style={{ marginBottom: 3 }}>
        • {line}
      </Text>
    ))}
    <Text style={styles.h2}>
      {data.hasVerification ? "Most urgent credentials" : "Credentials (no verification results)"}
    </Text>
    <TopRisks data={data} />
    <Text style={styles.h2}>By organization</Text>
    <Table
      columns={orgSummaryColumns}
      more={
        data.orgs.length > 5 || data.moreOrgs > 0
          ? `…and ${number(data.orgs.length - 5 + data.moreOrgs)} more in Appendix A.`
          : undefined
      }
      rows={data.orgs.slice(0, 5)}
    />
    <Text style={[styles.small, { marginTop: 10 }]}>
      Verified: TruffleHog confirmed the credential works. Unverified does not mean safe. The
      credential IDs match the Credentials CSV exported from the same page load. Details follow in
      the appendices.
    </Text>
  </Page>
);

const ScanDetails = ({ data }: { data: ReportData }) => (
  <>
    <View style={styles.meta}>
      <MetaItem label="Commit / event time of findings">
        {data.span[0] === null
          ? "No dated findings"
          : `${day(data.span[0])} – ${day(data.span[1])}`}
        {data.undated > 0 ? ` · ${number(data.undated)} undated` : ""}
      </MetaItem>
      <MetaItem label="Scan files">
        {data.files.length === 0
          ? "—"
          : data.files
              .map(
                (file) =>
                  `${file.name} (${number(file.results)} results, uploaded ${day(Date.parse(file.uploadedAt))})`,
              )
              .join("; ")}
      </MetaItem>
    </View>
    <Text style={styles.small}>
      Dates are when a secret was committed or posted, not when it was found. KPIs count credentials
      (one secret wherever it appears); the bar below counts findings.
    </Text>
    <Text style={styles.h2}>TruffleHog verification (findings)</Text>
    <StackedBar
      parts={(["verified", "unknown", "unverified", "not_checked"] as const).map((status) => [
        verificationLabels[status],
        data.totals[status],
        printColors[status],
      ])}
    />
    <Text style={[styles.small, { marginTop: 4 }]}>
      Unverified does not mean safe: the secret may be expired, revoked or not checkable. It still
      needs checking.
    </Text>
  </>
);

const riskColumns = (first: string): Array<Column<ReportRow>> => [
  {
    title: first,
    value: (row) => (
      <View>
        <Text style={{ fontWeight: 700 }}>{row.label}</Text>
        {row.detail ? <Text style={styles.small}>{row.detail}</Text> : null}
      </View>
    ),
    width: "30%",
  },
  {
    align: "right",
    title: "Verified",
    value: (row) => (
      <Text style={row.totals.verified > 0 ? { color: printColors.verified, fontWeight: 700 } : {}}>
        {number(row.totals.verified)}
      </Text>
    ),
    width: "10%",
  },
  { align: "right", title: "Unknown", value: (row) => number(row.totals.unknown), width: "10%" },
  {
    align: "right",
    title: "Unverified",
    value: (row) => number(row.totals.unverified),
    width: "10%",
  },
  { align: "right", title: "Findings", value: (row) => number(row.totals.total), width: "10%" },
  { title: "Top detectors", value: (row) => row.detectors.join(", "), width: "18%" },
  { align: "right", title: "Last seen", value: (row) => day(row.lastSeen), width: "12%" },
];

const morePlaces = (count: number, noun: string) =>
  count > 0 ? `…and ${number(count)} more ${noun}. The CSV export lists all of them.` : undefined;

const RiskPage = ({ data }: { data: ReportData }) => (
  <Page size="A4" style={styles.page}>
    <Chrome data={data} />
    <Text style={styles.h1}>Appendix A: Scan and exposure</Text>
    <ScanDetails data={data} />
    <Text style={styles.h2}>Exposure by organization</Text>
    <Text style={[styles.small, { marginBottom: 6 }]}>
      Counts are findings (one secret at one place), riskiest first. Sources without an
      organization, such as Slack or a filesystem, are listed by source type in brackets.
    </Text>
    <Table
      columns={riskColumns("Organization")}
      more={morePlaces(data.moreOrgs, "organizations")}
      rows={data.orgs}
    />
    <Text style={styles.h2}>Top repositories and locations</Text>
    <Table
      columns={riskColumns("Repository / location")}
      more={morePlaces(data.moreRepositories, "repositories and locations")}
      rows={data.repositories}
    />
  </Page>
);

const credentialColumns: Array<Column<ReportCredential>> = [
  {
    title: "Credential",
    value: (row) => <Text style={{ fontFamily: "Courier" }}>{row.id}</Text>,
    width: "11%",
  },
  { title: "Detector", value: (row) => row.detector, width: "14%" },
  { title: "TruffleHog", value: (row) => <StatusText status={row.verification} />, width: "14%" },
  { align: "right", title: "Repos", value: (row) => number(row.repositories), width: "8%" },
  { align: "right", title: "Places", value: (row) => number(row.locations), width: "8%" },
  { title: "Newest place", value: (row) => row.repository || row.org, width: "45%" },
];

const PatternsPage = ({ data }: { data: ReportData }) => (
  <Page size="A4" style={styles.page}>
    <Chrome data={data} />
    <Text style={styles.h1}>Appendix B: Patterns</Text>
    <View style={{ flexDirection: "row", gap: 24, marginTop: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.h2, { marginTop: 0 }]}>Detectors (findings)</Text>
        <BarList
          items={data.detectors}
          more={
            data.otherDetectors > 0 ? `Other detectors: ${number(data.otherDetectors)}` : undefined
          }
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.h2, { marginTop: 0 }]}>Sources (findings)</Text>
        <BarList items={data.sources} />
      </View>
    </View>
    <Text style={styles.h2}>Credentials found in more than one repository</Text>
    <Text style={[styles.small, { marginBottom: 6 }]}>
      One rotation fixes every copy. The credential ID matches the Credentials CSV exported from the
      same page load.
    </Text>
    {data.spread.length === 0 ? (
      <Text>No credential appears in more than one repository or location.</Text>
    ) : (
      <Table columns={credentialColumns} rows={data.spread} />
    )}
  </Page>
);

const fileLine = (row: ReportCredential) => {
  const parts = row.file.split("/");
  const short = parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : row.file;
  return `${short}${row.line === null ? "" : `:${row.line}`}`;
};

const actionColumns: Array<Column<ReportCredential>> = [
  {
    title: "Credential",
    value: (row) => <Text style={{ fontFamily: "Courier" }}>{row.id}</Text>,
    width: "10%",
  },
  { title: "Detector", value: (row) => row.detector, width: "12%" },
  { title: "TruffleHog", value: (row) => <StatusText status={row.verification} />, width: "13%" },
  {
    title: "Repository / location",
    value: (row) => (
      <View>
        <Text>{row.repository || "—"}</Text>
        {row.file ? <Text style={styles.small}>{fileLine(row)}</Text> : null}
      </View>
    ),
    width: "33%",
  },
  { align: "right", title: "Places", value: (row) => number(row.locations), width: "7%" },
  { align: "right", title: "Last seen", value: (row) => day(row.lastSeen), width: "11%" },
  { title: "Contact", value: (row) => row.lastAuthor || "—", width: "14%" },
];

const OrgSection = ({ data, section }: { data: ReportData; section: ReportSection }) => (
  <Page size="A4" style={styles.page}>
    <Chrome data={data} />
    <Text style={styles.small}>Appendix C: Organization detail</Text>
    <Text style={styles.h1}>{section.org}</Text>
    <Text style={styles.muted}>
      {number(section.totals.total)} findings · {number(section.totals.verified)} verified ·{" "}
      {number(section.totals.unknown)} unknown · {number(section.totals.credentials)} credentials
    </Text>
    <Text style={styles.h2}>Repositories and locations</Text>
    <Table
      columns={riskColumns("Repository / location")}
      more={morePlaces(section.moreRepositories, "repositories and locations")}
      rows={section.repositories}
    />
    <Text style={styles.h2}>
      {data.hasVerification
        ? "Credentials to act on: Verified and Unknown"
        : "Credentials (no verification results)"}
    </Text>
    {section.actions.length === 0 ? (
      <Text>No Verified or Unknown credential in this organization.</Text>
    ) : (
      <>
        <Text style={[styles.small, { marginBottom: 6 }]}>
          Most urgent first. Track each one in your ticketing system. Contact is the author of the
          newest commit or message, the person to ask, not necessarily the owner.
        </Text>
        <Table
          columns={actionColumns}
          more={
            section.moreActions > 0
              ? `…and ${number(section.moreActions)} more credentials. Filter the dashboard to this organization for the full list.`
              : undefined
          }
          rows={section.actions}
        />
      </>
    )}
  </Page>
);

const DefinitionsPage = ({ data }: { data: ReportData }) => (
  <Page size="A4" style={styles.page}>
    <Chrome data={data} />
    <Text style={styles.h1}>Appendix D: Definitions</Text>
    {data.definitions.map(([term, meaning]) => (
      <View key={term} style={{ flexDirection: "row", marginBottom: 4 }} wrap={false}>
        <Text style={{ fontWeight: 700, width: 90 }}>{term}</Text>
        <Text style={{ flex: 1 }}>{meaning}</Text>
      </View>
    ))}
    <Text style={styles.h2}>How this report is built</Text>
    {[
      "Finding: one secret at one place (repository, file and line). Rescans of the same place count once.",
      "Credential: one secret wherever it appears, so counts of credentials can be lower than counts of findings. Rotating it once fixes every copy.",
      "TruffleHog's verification is shown as of the newest uploaded scan. Verified means the provider accepted the secret at scan time, not necessarily today.",
      "Secrets are masked when a file is loaded. This report contains no secret values or parts of them.",
    ].map((line) => (
      <Text key={line} style={{ marginBottom: 3 }}>
        • {line}
      </Text>
    ))}
  </Page>
);

export const ReportDocument = ({ data }: { data: ReportData }): ReactElement<DocumentProps> => (
  <Document
    creator="TruffleHog Explorer"
    producer="TruffleHog Explorer"
    title={`Secret exposure report – ${data.scope}`}
  >
    <SummaryPage data={data} />
    <RiskPage data={data} />
    <PatternsPage data={data} />
    {data.sections.map((section) => (
      <OrgSection data={data} key={section.org} section={section} />
    ))}
    <DefinitionsPage data={data} />
  </Document>
);

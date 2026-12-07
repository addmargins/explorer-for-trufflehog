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
import { verificationLabels, verificationOrder } from "../lib/enums.ts";
import { type BucketCounts, skippedOnlyDetail } from "../lib/summary.ts";
import type { VerificationStatus } from "../lib/types.ts";
import cjk from "./fonts/report-cjk.woff2?inline";
import bold from "./fonts/report-sans-bold.woff2?inline";
import regular from "./fonts/report-sans-regular.woff2?inline";
import {
  listsNote,
  outsideLegend,
  outsideMark,
  plural,
  type ReportCredential,
  type ReportData,
  type ReportRow,
  type ReportSection,
  reportDay,
} from "./report-data.ts";

// SIL OFL 1.1 subsets from scripts/build-pdf-fonts.py. Data URLs, because the CSP blocks every
// network request.
export const fontFamilies = ["Report Sans", "Report CJK"];
Font.register({
  family: "Report Sans",
  fonts: [
    { fontWeight: 400, src: regular },
    { fontWeight: 700, src: bold },
  ],
});
Font.register({ family: "Report CJK", src: cjk });
const narrowestColumnChars = 12;
Font.registerHyphenationCallback((word) =>
  word
    .split(/(?<=[/@_-])/)
    .flatMap((part) =>
      part.length > narrowestColumnChars ? (part.match(/.{1,8}/gsu) ?? []) : [part],
    )
    .map((string) => ({ hyphen: null, string })),
);

const muted = "#5b6570";
const rule = "#d8dde3";

const printColors: Record<VerificationStatus, string> = {
  verification_skipped: "#4a5561",
  unknown: "#c98a00",
  unverified: "#9aa3ad",
  verified: "#b3261e",
};

const chrome = {
  color: muted,
  flexDirection: "row",
  fontSize: 7,
  justifyContent: "space-between",
  left: 36,
  position: "absolute",
  right: 36,
} as const;

const a4HeightPt = 842;

const styles = StyleSheet.create({
  bold: { fontWeight: 700 },
  bullet: { marginBottom: 3 },
  cell: { paddingHorizontal: 3, paddingVertical: 3 },
  // `bottom` is not honoured for fixed elements, so place it from the top.
  footer: {
    ...chrome,
    borderTopColor: rule,
    borderTopWidth: 0.5,
    paddingTop: 4,
    top: a4HeightPt - 30,
  },
  h1: { fontSize: 20, fontWeight: 700, lineHeight: 1.25, marginBottom: 2 },
  h2: { fontSize: 12, fontWeight: 700, lineHeight: 1.3, marginBottom: 6, marginTop: 14 },
  header: { ...chrome, top: 18 },
  muted: { color: muted },
  notice: { borderLeftWidth: 3, marginTop: 10, padding: 8 },
  page: {
    color: "#1b1f24",
    fontFamily: fontFamilies,
    fontSize: 9,
    lineHeight: 1.35,
    paddingBottom: 48,
    paddingHorizontal: 36,
    paddingTop: 40,
  },
  kpi: { borderColor: rule, borderTopWidth: 3, borderWidth: 0.5, flex: 1, padding: 8 },
  kpiDetail: { marginTop: 2, minHeight: 21 },
  kpiValue: { fontSize: 22, fontWeight: 700, lineHeight: 1.2, marginTop: 4 },
  mono: { fontFamily: "Courier" },
  row: { alignItems: "center", flexDirection: "row" },
  small: { color: muted, fontSize: 7.5 },
  swatch: { borderColor: "#c4cad1", borderWidth: 0.5, height: 7, marginRight: 4, width: 7 },
  tableHead: {
    backgroundColor: "#f3f5f7",
    color: muted,
    flexDirection: "row",
    fontSize: 7.5,
    fontWeight: 700,
  },
  tableRow: { borderBottomColor: rule, borderBottomWidth: 0.5, flexDirection: "row" },
});

const intro = [styles.small, { marginBottom: 6 }];
const note = [styles.small, { marginTop: 4 }];
const h2Top = [styles.h2, { marginTop: 0 }];
const verifiedStyle = { color: printColors.verified, fontWeight: 700 };

const number = (value: number) => value.toLocaleString("en-US");

const day = (time: number | null) => (time === null ? "—" : reportDay(time));

const ReportPage = ({ data, children }: { data: ReportData; children: ReactNode }) => (
  <Page size="A4" style={styles.page}>
    <View fixed style={styles.header}>
      <Text>Explorer for TruffleHog · TruffleHog results report</Text>
      <Text>
        Scope: {data.scope} · {data.timeZone}
      </Text>
    </View>
    <View fixed style={styles.footer}>
      <Text>Contains no secret values · Created {data.created}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
    {children}
  </Page>
);

const Bullets = ({ lines }: { lines: ReadonlyArray<string> }) =>
  lines.map((line) => (
    <Text key={line} style={styles.bullet}>
      • {line}
    </Text>
  ));

type Column<T> = [title: string, width: string, value: (row: T) => ReactNode, align?: "right"];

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
      {columns.map(([title, width, , align]) => (
        <Text key={title} style={[styles.cell, { textAlign: align ?? "left", width }]}>
          {title}
        </Text>
      ))}
    </View>
    {rows.map((row, index) => (
      <View key={index} style={styles.tableRow} wrap={false}>
        {columns.map(([title, width, value, align]) => {
          const content = value(row);
          return (
            <View
              key={title}
              style={[
                styles.cell,
                { alignItems: align === "right" ? "flex-end" : "flex-start", width },
              ]}
            >
              {typeof content === "string" ? <Text>{content}</Text> : content}
            </View>
          );
        })}
      </View>
    ))}
    {rows.length === 0 ? <Text style={note}>None.</Text> : null}
    {more ? <Text style={note}>{more}</Text> : null}
  </View>
);

const andMore = (more: number, rest: string) =>
  more > 0 ? `…and ${number(more)} more${rest}` : undefined;

const Swatch = ({ color }: { color: string }) => (
  <View style={[styles.swatch, { backgroundColor: color }]} />
);

const CredentialStatus = ({ row }: { row: ReportCredential }) => (
  <View style={styles.row}>
    <Swatch color={printColors[row.verification]} />
    <Text>
      {verificationLabels[row.verification]}
      {row.outside ? outsideMark : ""}
    </Text>
  </View>
);

const OutsideLegend = ({ rows }: { rows: ReadonlyArray<ReportCredential> }) =>
  rows.some((row) => row.outside) ? <Text style={intro}>{outsideLegend}</Text> : null;

const Label = ({ bold, row }: { bold?: boolean; row: ReportRow }) => (
  <View>
    <Text style={bold ? styles.bold : {}}>{row.label}</Text>
    {row.detail ? <Text style={styles.small}>{row.detail}</Text> : null}
  </View>
);

const Verified = ({ row }: { row: ReportRow }) => (
  <Text style={row.totals.verified > 0 ? verifiedStyle : {}}>{number(row.totals.verified)}</Text>
);

const StackedBar = ({ totals }: { totals: ReportData["totals"] }) => {
  const total = verificationOrder.reduce((sum, status) => sum + totals[status], 0);
  return (
    <View>
      <View style={{ flexDirection: "row", height: 12 }}>
        {verificationOrder.map((status) =>
          totals[status] > 0 ? (
            <View
              key={status}
              style={{ backgroundColor: printColors[status], flexGrow: totals[status] }}
            />
          ) : null,
        )}
        {total === 0 ? <View style={{ backgroundColor: "#eef1f4", flexGrow: 1 }} /> : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 4 }}>
        {verificationOrder.map((status) => (
          <View key={status} style={[styles.row, { marginRight: 12 }]}>
            <Swatch color={printColors[status]} />
            <Text>
              {verificationLabels[status]} <Text style={styles.bold}>{number(totals[status])}</Text>{" "}
              <Text style={styles.muted}>
                ({total === 0 ? "0%" : `${Math.round((totals[status] / total) * 100)}%`})
              </Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const BarList = ({ items, more }: { items: Array<[string, number]>; more?: string }) => {
  const max = Math.max(1, ...items.map(([, value]) => value));
  return (
    <View>
      {items.map(([label, value]) => (
        <View key={label} style={[styles.row, { marginBottom: 3 }]} wrap={false}>
          <Text style={{ width: 120 }}>{label || "(none)"}</Text>
          <View style={{ backgroundColor: "#eef1f4", flexGrow: 1, height: 8, marginHorizontal: 6 }}>
            <View
              style={{ backgroundColor: "#4f6d8a", height: 8, width: `${(value / max) * 100}%` }}
            />
          </View>
          <Text style={{ textAlign: "right", width: 34 }}>{number(value)}</Text>
        </View>
      ))}
      {more ? <Text style={styles.small}>{more}</Text> : null}
    </View>
  );
};

const countsDetail = ({ credentials, findings }: BucketCounts) =>
  `${credentials === 1 ? "credential" : "credentials"} (${plural(findings, "finding")})`;

const Kpis = ({ data }: { data: ReportData }) => {
  const { counts, hasVerification } = data;
  const verdict = (bucket: BucketCounts) =>
    hasVerification ? [number(bucket.credentials), countsDetail(bucket)] : ["—", skippedOnlyDetail];
  const kpis = [
    ["Verified", printColors.verified, ...verdict(counts.verified)],
    ["Unknown", printColors.unknown, ...verdict(counts.unknown)],
    ["Verified in 2+ repositories", "#7a4b9a", ...verdict(counts.spreadVerified)],
    [
      "Credentials",
      "#1f6fb2",
      number(counts.total.credentials),
      `in ${plural(counts.total.findings, "finding")}`,
    ],
  ];
  return (
    <View style={{ flexDirection: "row", gap: 6, marginTop: 14 }}>
      {kpis.map(([label, color, value, detail]) => (
        <View key={label} style={[styles.kpi, { borderTopColor: color }]}>
          <Text style={[styles.small, styles.bold, { textTransform: "uppercase" }]}>{label}</Text>
          <Text style={styles.kpiValue}>{value}</Text>
          <Text style={[styles.small, styles.kpiDetail]}>{detail}</Text>
        </View>
      ))}
    </View>
  );
};

const MetaItem = ({ label, children }: { label: string; children: ReactNode }) => (
  <View style={{ marginBottom: 6, width: "50%" }}>
    <Text style={styles.small}>{label}</Text>
    <Text>{children}</Text>
  </View>
);

const Notices = ({ data }: { data: ReportData }) => {
  const unchecked = data.files.filter((file) => file.notChecked);
  return unchecked.length === 0 ? null : (
    <View style={[styles.notice, { backgroundColor: "#f3f5f7", borderLeftColor: "#9aa3ad" }]}>
      <Text>
        <Text style={styles.bold}>
          {unchecked.length === 1 ? "1 file is" : `${number(unchecked.length)} files are`} marked as
          run with --no-verification
        </Text>{" "}
        ({unchecked.map((file) => file.name).join(", ")}). Their Unverified results show as
        Verification skipped, unless another file checked the same secret.
      </Text>
    </View>
  );
};

const CredentialsHeading = ({ data }: { data: ReportData }) => (
  <Text style={styles.h2}>
    {data.hasVerification
      ? data.skippedFindings > 0
        ? "Credentials that are Verified, Unknown or Verification skipped"
        : "Verified and Unknown credentials"
      : "Credentials that are Verification skipped"}
  </Text>
);

const topRiskColumns: Array<Column<ReportCredential>> = [
  ["Credential", "11%", (row) => <Text style={styles.mono}>{row.id}</Text>],
  ["TruffleHog", "14%", (row) => <CredentialStatus row={row} />],
  ["Detector", "13%", (row) => row.detector],
  ["Organization", "15%", (row) => row.org],
  ["Repository / location", "24%", (row) => row.repository || "—"],
  ["Repos\n(all files)", "10%", (row) => number(row.repositories), "right"],
  ["Earliest timestamp", "13%", (row) => day(row.firstSeen), "right"],
];

const orgSummaryColumns: Array<Column<ReportRow>> = [
  ["Organization", "40%", (row) => <Label row={row} />],
  ["Verified findings", "15%", (row) => <Verified row={row} />, "right"],
  ["Unknown findings", "15%", (row) => number(row.totals.unknown), "right"],
  ["Credentials", "15%", (row) => number(row.totals.credentials), "right"],
  ["Findings", "15%", (row) => number(row.totals.total), "right"],
];

const SummaryPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>TruffleHog results: summary</Text>
    <View style={{ fontSize: 10.5, marginTop: 4 }}>
      <Text>
        <Text style={styles.bold}>Period: </Text>
        {data.period}
      </Text>
      <Text>
        <Text style={styles.bold}>Covers: </Text>
        {data.covers.join(" ")}
      </Text>
      <Text style={[styles.small, { marginTop: 2 }]}>{listsNote}</Text>
    </View>
    <Notices data={data} />
    <Kpis data={data} />
    {data.elsewhere ? <Text style={note}>{data.elsewhere}</Text> : null}
    <Text style={styles.h2}>Summary</Text>
    <Bullets lines={data.takeaways} />
    <CredentialsHeading data={data} />
    <OutsideLegend rows={data.topRisks} />
    <Table columns={topRiskColumns} more={data.moreRisks} rows={data.topRisks} />
    <Text style={styles.h2}>By organization</Text>
    <Text style={intro}>{data.orgsOrder}</Text>
    <Table columns={orgSummaryColumns} more={data.moreSummaryOrgs} rows={data.orgs.slice(0, 5)} />
    <Text style={[styles.small, { marginTop: 10 }]}>
      Credential IDs match the CSV exported from the same set of files. Definitions are in Appendix
      D.
    </Text>
  </ReportPage>
);

const riskColumns = (first: string): Array<Column<ReportRow>> => [
  [first, "26%", (row) => <Label bold row={row} />],
  ["Verified findings", "9%", (row) => <Verified row={row} />, "right"],
  ["Unknown findings", "9%", (row) => number(row.totals.unknown), "right"],
  ["Verification skipped", "9%", (row) => number(row.totals.verification_skipped), "right"],
  ["Unverified findings", "9%", (row) => number(row.totals.unverified), "right"],
  ["Findings", "9%", (row) => number(row.totals.total), "right"],
  ["Top detectors", "17%", (row) => row.detectors.join(", ")],
  ["Latest timestamp", "12%", (row) => day(row.lastSeen), "right"],
];

const RiskPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>Appendix A: Scan and findings</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 10 }}>
      <MetaItem label="Earliest timestamps of findings">
        {data.span[0] === null
          ? "No findings with a timestamp"
          : `${day(data.span[0])} – ${day(data.span[1])}`}
        {data.undated > 0 ? ` · ${number(data.undated)} with no timestamp` : ""}
      </MetaItem>
      {data.filtered ? (
        <MetaItem label="Filters used for this report">{data.filters.join("; ")}</MetaItem>
      ) : null}
      <MetaItem label="Scan files">
        {data.files.length === 0
          ? "—"
          : data.files.map((file) => `${file.name} (${plural(file.results, "result")})`).join("; ")}
      </MetaItem>
    </View>
    <Text style={styles.small}>
      Dates are when a secret was committed or posted, not when it was found. KPIs count credentials
      (one secret wherever it appears); the bar below counts findings.
    </Text>
    <Text style={styles.h2}>Status (findings)</Text>
    <StackedBar totals={data.totals} />
    <Text style={note}>
      Unverified: {data.definitions.find(([term]) => term === "Unverified")?.[1]}
    </Text>
    <Text style={styles.h2}>Findings by organization</Text>
    <Text style={intro}>
      Counts are findings (one secret at one location), sorted by Verified, then Unknown, then
      findings. Sources without an organization, such as Jenkins or a filesystem, are listed by
      source type in brackets.
    </Text>
    <Table columns={riskColumns("Organization")} more={data.moreOrgs} rows={data.orgs} />
    <Text style={styles.h2}>Top repositories and locations</Text>
    <Text style={intro}>{data.repositoriesOrder}</Text>
    <Table
      columns={riskColumns("Repository / location")}
      more={data.moreRepositories}
      rows={data.repositories}
    />
  </ReportPage>
);

const credentialColumns: Array<Column<ReportCredential>> = [
  ["Credential", "11%", (row) => <Text style={styles.mono}>{row.id}</Text>],
  ["Detector", "14%", (row) => row.detector],
  ["TruffleHog", "14%", (row) => <CredentialStatus row={row} />],
  ["Repos\n(all files)", "10%", (row) => number(row.repositories), "right"],
  ["Locations\n(all files)", "11%", (row) => number(row.allLocations), "right"],
  ["Newest location in this report", "40%", (row) => row.repository || row.org],
];

const PatternsPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>Appendix B: Patterns</Text>
    <View style={{ flexDirection: "row", gap: 24, marginTop: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={h2Top}>Detectors (findings)</Text>
        <BarList items={data.detectors} more={data.moreDetectors} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={h2Top}>Sources (findings)</Text>
        <BarList items={data.sources} more={data.moreSources} />
      </View>
    </View>
    <Text style={styles.h2}>Credentials in 2 or more repositories</Text>
    {data.spread.length === 0 ? (
      <Text>No credential appears in 2 or more repositories.</Text>
    ) : (
      <>
        <Text style={intro}>
          {data.spreadOrder} The credential ID matches the Credentials CSV exported from the same
          page load.
        </Text>
        <OutsideLegend rows={data.spread} />
        <Table columns={credentialColumns} more={data.moreSpread} rows={data.spread} />
      </>
    )}
  </ReportPage>
);

const fileLine = (row: ReportCredential) => {
  const parts = row.file.split("/");
  const short = parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : row.file;
  return `${short}${row.line === null ? "" : `:${row.line}`}`;
};

const actionColumns: Array<Column<ReportCredential>> = [
  ["Credential", "10%", (row) => <Text style={styles.mono}>{row.id}</Text>],
  ["Detector", "12%", (row) => row.detector],
  ["TruffleHog", "13%", (row) => <CredentialStatus row={row} />],
  [
    "Repository / location",
    "44%",
    (row) => (
      <View>
        <Text>{row.repository || "—"}</Text>
        {row.file ? <Text style={styles.small}>{fileLine(row)}</Text> : null}
      </View>
    ),
  ],
  ["Locations\nin this org", "10%", (row) => number(row.locations), "right"],
  ["Latest timestamp", "11%", (row) => day(row.lastSeen), "right"],
];

const OrgSection = ({
  data,
  more,
  section,
}: {
  data: ReportData;
  section: ReportSection;
  more?: string;
}) => (
  <ReportPage data={data}>
    <Text style={styles.small}>Appendix C: Organization detail</Text>
    {more ? <Text style={[styles.small, { marginBottom: 8 }]}>{more}</Text> : null}
    <Text style={styles.h1}>{section.org}</Text>
    <Text style={styles.muted}>
      {number(section.totals.total)} findings · {number(section.totals.verified)} verified ·{" "}
      {number(section.totals.unknown)} unknown ·{" "}
      {section.totals.verification_skipped > 0
        ? `${number(section.totals.verification_skipped)} verification skipped · `
        : ""}
      {number(section.totals.credentials)} credentials
    </Text>
    <Text style={styles.h2}>Repositories and locations</Text>
    <Text style={intro}>
      Counts are findings in this organization, by the status of their credential.
    </Text>
    <Table
      columns={riskColumns("Repository / location")}
      more={section.moreRepositories}
      rows={section.repositories}
    />
    <CredentialsHeading data={data} />
    {section.actions.length === 0 ? (
      <Text>No Verified or Unknown credential in this organization.</Text>
    ) : (
      <>
        <Text style={intro}>Verified first. Status comes from all uploaded files.</Text>
        <OutsideLegend rows={section.actions} />
        <Table
          columns={actionColumns}
          more={andMore(
            section.moreActions,
            ` ${section.moreActions === 1 ? "credential" : "credentials"}. Scope the dashboard to this organization for the full list.`,
          )}
          rows={section.actions}
        />
      </>
    )}
  </ReportPage>
);

const DefinitionsPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>Appendix D: Definitions</Text>
    {data.definitions.map(([term, meaning]) => (
      <View key={term} style={{ flexDirection: "row", marginBottom: 4 }} wrap={false}>
        <Text style={{ fontWeight: 700, width: 90 }}>{term}</Text>
        <Text style={{ flex: 1 }}>{meaning}</Text>
      </View>
    ))}
    <Text style={styles.h2}>How this report is built</Text>
    <Bullets
      lines={[
        "Finding: one secret at one location (repository, file and line). Rescans of the same location count once.",
        "Credential: one secret wherever it appears, so counts of credentials can be lower than counts of findings.",
        "Credential IDs (C-0001) are valid only within this report. Another scan or set of files numbers them again.",
        "A credential has one status, its riskiest checked result across the uploaded files: Verified, then Unknown, then Unverified. Every location of the credential shows it. Verified means the provider accepted the secret at scan time, not necessarily today.",
        "Secrets are masked when a file is loaded. This report contains no secret values or parts of them.",
      ]}
    />
  </ReportPage>
);

export const ReportDocument = ({ data }: { data: ReportData }): ReactElement<DocumentProps> => (
  <Document
    creator="Explorer for TruffleHog"
    producer="Explorer for TruffleHog"
    title={`TruffleHog results report – ${data.scope}`}
  >
    <SummaryPage data={data} />
    <RiskPage data={data} />
    <PatternsPage data={data} />
    {data.sections.map((section, index) => (
      <OrgSection
        data={data}
        key={section.org}
        more={index === 0 ? data.moreSections : undefined}
        section={section}
      />
    ))}
    <DefinitionsPage data={data} />
  </Document>
);

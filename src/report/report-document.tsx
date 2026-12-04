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
Font.registerHyphenationCallback((word) =>
  word
    .split(/(?<=[/@_-])/)
    .flatMap((part) => (part.length > 12 ? (part.match(/.{1,8}/gsu) ?? []) : [part]))
    .map((string) => ({ hyphen: null, string })),
);

const muted = "#5b6570";
const rule = "#d8dde3";

const printColors: Record<VerificationStatus, string> = {
  not_checked: "#e3e7ec",
  unknown: "#c98a00",
  unverified: "#9aa3ad",
  verified: "#b3261e",
};

const statuses = ["verified", "unknown", "unverified", "not_checked"] as const;

const chrome = {
  color: muted,
  flexDirection: "row",
  fontSize: 7,
  justifyContent: "space-between",
  left: 36,
  position: "absolute",
  right: 36,
} as const;

const styles = StyleSheet.create({
  bold: { fontWeight: 700 },
  bullet: { marginBottom: 3 },
  cell: { paddingHorizontal: 3, paddingVertical: 3 },
  // A4 is 842pt tall. `bottom` is not honoured for fixed elements, so place it from the top.
  footer: { ...chrome, borderTopColor: rule, borderTopWidth: 0.5, paddingTop: 4, top: 812 },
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

const dateParts = { day: "2-digit", month: "short", year: "numeric" } as const;

const day = (time: number | null) =>
  time === null ? "—" : new Date(time).toLocaleDateString("en-US", dateParts);

const stamp = (time: number) =>
  new Date(time).toLocaleString("en-US", {
    ...dateParts,
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });

const ReportPage = ({ data, children }: { data: ReportData; children: ReactNode }) => (
  <Page size="A4" style={styles.page}>
    <View fixed style={styles.header}>
      <Text>Explorer for TruffleHog · TruffleHog results report</Text>
      <Text>Scope: {data.scope}</Text>
    </View>
    <View fixed style={styles.footer}>
      <Text>Contains no secret values · generated {stamp(data.generatedAt)}</Text>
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
      // Rows have no stable id of their own; the order is fixed for one render.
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

const Status = ({ status }: { status: VerificationStatus }) => (
  <View style={styles.row}>
    <Swatch color={printColors[status]} />
    <Text>{verificationLabels[status]}</Text>
  </View>
);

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
  const total = statuses.reduce((sum, status) => sum + totals[status], 0);
  return (
    <View>
      <View style={{ flexDirection: "row", height: 12 }}>
        {statuses.map((status) =>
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
        {statuses.map((status) => (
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

const Kpis = ({ data }: { data: ReportData }) => {
  const { credentials, hasVerification } = data;
  const verdict = (value: number, detail: string) =>
    hasVerification ? [number(value), detail] : ["—", "no verification results in these files"];
  const kpis = [
    [
      "Verified",
      printColors.verified,
      ...verdict(credentials.verified, "credentials TruffleHog Verified"),
    ],
    [
      "Unknown",
      printColors.unknown,
      ...verdict(credentials.unknown, "verification failed with an error"),
    ],
    [
      "Verified in 2+ repositories",
      "#7a4b9a",
      ...verdict(credentials.spreadVerified, "Verified credentials in 2 or more repositories"),
    ],
    [
      "Credentials",
      "#1f6fb2",
      number(credentials.total),
      `distinct secrets in ${number(data.totals.total)} findings`,
    ],
  ];
  return (
    <View style={{ flexDirection: "row", gap: 6, marginTop: 14 }}>
      {kpis.map(([label, color, value, detail]) => (
        <View key={label} style={[styles.kpi, { borderTopColor: color }]}>
          <Text style={[styles.small, styles.bold, { textTransform: "uppercase" }]}>{label}</Text>
          <Text style={styles.kpiValue}>{value}</Text>
          <Text style={[styles.small, { marginTop: 2 }]}>{detail}</Text>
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
  return (
    <>
      {data.filtered ? (
        <View
          style={[
            styles.notice,
            { backgroundColor: "#fdf0ef", borderLeftColor: printColors.verified },
          ]}
        >
          <Text style={styles.bold}>Filtered view: these totals are not the full scan.</Text>
          {data.filters.map((filter) => (
            <Text key={filter}>• {filter}</Text>
          ))}
        </View>
      ) : null}
      {unchecked.length > 0 ? (
        <View style={[styles.notice, { backgroundColor: "#f3f5f7", borderLeftColor: "#9aa3ad" }]}>
          <Text>
            <Text style={styles.bold}>
              {unchecked.length === 1 ? "1 file is" : `${unchecked.length} files are`} marked as
              scanned with --no-verification
            </Text>{" "}
            ({unchecked.map((file) => file.name).join(", ")}). Their unverified findings show as Not
            checked.
          </Text>
        </View>
      ) : null}
    </>
  );
};

const CredentialsHeading = ({ data }: { data: ReportData }) => (
  <Text style={styles.h2}>
    {data.hasVerification
      ? "Verified and Unknown credentials"
      : "Credentials (no verification results)"}
  </Text>
);

const topRiskColumns: Array<Column<ReportCredential>> = [
  ["Credential", "11%", (row) => <Text style={styles.mono}>{row.id}</Text>],
  ["TruffleHog", "14%", (row) => <Status status={row.verification} />],
  ["Detector", "13%", (row) => row.detector],
  ["Organization", "15%", (row) => row.org],
  ["Repository / location", "28%", (row) => row.repository || "—"],
  ["Repos", "6%", (row) => number(row.repositories), "right"],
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
    <Text style={[styles.muted, { fontSize: 11 }]}>
      {data.scope} · {stamp(data.generatedAt)}
    </Text>
    <Notices data={data} />
    <Kpis data={data} />
    <Text style={styles.h2}>Summary</Text>
    <Bullets lines={data.takeaways} />
    <CredentialsHeading data={data} />
    <Table
      columns={topRiskColumns}
      more={andMore(data.moreRisks, ". Appendix C lists them by organization.")}
      rows={data.topRisks}
    />
    <Text style={styles.h2}>By organization</Text>
    <Table
      columns={orgSummaryColumns}
      more={andMore(data.orgs.length - 5 + data.moreOrgs, " in Appendix A.")}
      rows={data.orgs.slice(0, 5)}
    />
    <Text style={[styles.small, { marginTop: 10 }]}>
      Credential IDs match a CSV exported with the same files loaded. Definitions are in Appendix D.
    </Text>
  </ReportPage>
);

const riskColumns = (first: string): Array<Column<ReportRow>> => [
  [first, "30%", (row) => <Label bold row={row} />],
  ["Verified", "10%", (row) => <Verified row={row} />, "right"],
  ["Unknown", "10%", (row) => number(row.totals.unknown), "right"],
  ["Unverified", "10%", (row) => number(row.totals.unverified), "right"],
  ["Findings", "10%", (row) => number(row.totals.total), "right"],
  ["Top detectors", "18%", (row) => row.detectors.join(", ")],
  ["Latest timestamp", "12%", (row) => day(row.lastSeen), "right"],
];

const morePlaces = (more: number, noun: string) =>
  andMore(more, ` ${noun}. The CSV export lists all of them.`);

const RiskPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>Appendix A: Scan and findings</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 10 }}>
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
    <StackedBar totals={data.totals} />
    <Text style={note}>
      Unverified: {data.definitions.find(([term]) => term === "Unverified")?.[1]}
    </Text>
    <Text style={styles.h2}>Findings by organization</Text>
    <Text style={intro}>
      Counts are findings (one secret at one location), sorted by Verified, then Unknown, then
      findings. Sources without an organization, such as Slack or a filesystem, are listed by source
      type in brackets.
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
  </ReportPage>
);

const credentialColumns: Array<Column<ReportCredential>> = [
  ["Credential", "11%", (row) => <Text style={styles.mono}>{row.id}</Text>],
  ["Detector", "14%", (row) => row.detector],
  ["TruffleHog", "14%", (row) => <Status status={row.verification} />],
  ["Repos", "8%", (row) => number(row.repositories), "right"],
  ["Locations", "8%", (row) => number(row.locations), "right"],
  ["Newest location", "45%", (row) => row.repository || row.org],
];

const PatternsPage = ({ data }: { data: ReportData }) => (
  <ReportPage data={data}>
    <Text style={styles.h1}>Appendix B: Patterns</Text>
    <View style={{ flexDirection: "row", gap: 24, marginTop: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={h2Top}>Detectors (findings)</Text>
        <BarList
          items={data.detectors}
          more={
            data.otherDetectors > 0 ? `Other detectors: ${number(data.otherDetectors)}` : undefined
          }
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={h2Top}>Sources (findings)</Text>
        <BarList items={data.sources} />
      </View>
    </View>
    <Text style={styles.h2}>Credentials in 2 or more repositories</Text>
    <Text style={intro}>
      The credential ID matches a Credentials CSV exported with the same files loaded.
    </Text>
    {data.spread.length === 0 ? (
      <Text>No credential appears in 2 or more repositories.</Text>
    ) : (
      <Table columns={credentialColumns} rows={data.spread} />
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
  ["TruffleHog", "13%", (row) => <Status status={row.verification} />],
  [
    "Repository / location",
    "47%",
    (row) => (
      <View>
        <Text>{row.repository || "—"}</Text>
        {row.file ? <Text style={styles.small}>{fileLine(row)}</Text> : null}
      </View>
    ),
  ],
  ["Locations", "7%", (row) => number(row.locations), "right"],
  ["Latest timestamp", "11%", (row) => day(row.lastSeen), "right"],
];

const OrgSection = ({ data, section }: { data: ReportData; section: ReportSection }) => (
  <ReportPage data={data}>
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
    <CredentialsHeading data={data} />
    {section.actions.length === 0 ? (
      <Text>No Verified or Unknown credential in this organization.</Text>
    ) : (
      <>
        <Text style={intro}>Verified first.</Text>
        <Table
          columns={actionColumns}
          more={andMore(
            section.moreActions,
            " credentials. Filter the dashboard to this organization for the full list.",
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
        "Credential ID: numbered for this report, Verified first. Other files renumber it, so track tickets by the CSV's finding_key.",
        "TruffleHog's verification is shown as of the newest uploaded scan. Verified means the provider accepted the secret at scan time, not necessarily today.",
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
    {data.sections.map((section) => (
      <OrgSection data={data} key={section.org} section={section} />
    ))}
    <DefinitionsPage data={data} />
  </Document>
);

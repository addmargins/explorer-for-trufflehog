import { Font, pdf } from "@react-pdf/renderer";
import { fontFamilies, ReportDocument } from "./report-document.tsx";
import { buildReportData, type ReportInput } from "./report-data.ts";

// Helvetica, the last fallback, draws Windows-1252 beyond Latin-1.
const windows1252 = [
  0x01_52, 0x01_53, 0x01_60, 0x01_61, 0x01_78, 0x01_7d, 0x01_7e, 0x01_92, 0x02_c6, 0x02_dc, 0x20_13,
  0x20_14, 0x20_18, 0x20_19, 0x20_1a, 0x20_1c, 0x20_1d, 0x20_1e, 0x20_20, 0x20_21, 0x20_22, 0x20_26,
  0x20_30, 0x20_39, 0x20_3a, 0x20_ac, 0x21_22,
];
const drawable = async (): Promise<Set<number>> => {
  const sets = await Promise.all(
    fontFamilies.map(async (fontFamily) => {
      await Font.load({ fontFamily });
      return Font.getFont({ fontFamily })?.data?.characterSet ?? [];
    }),
  );
  return new Set([...sets.flat(), ...windows1252]);
};

/** Loaded on demand: the PDF engine and fonts are evaluated only when someone exports. */
export const renderReport = async (input: ReportInput): Promise<Blob> =>
  pdf(ReportDocument({ data: buildReportData(input, await drawable()) })).toBlob();

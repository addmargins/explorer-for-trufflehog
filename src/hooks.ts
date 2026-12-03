import { useEffect } from "react";
import { plural } from "./components/common.tsx";
import { type ParseResult, parseTruffleHogText } from "./lib/parse.ts";
import { createSampleFile } from "./lib/sample.ts";
import type { UploadedFile } from "./lib/types.ts";

export type Notify = (message: string, tone?: "error" | "info") => void;

/** Larger files would freeze the tab: the whole text has to sit in memory to be parsed. */
const maxFileBytes = 512 * 1024 * 1024;

const toUpload = (name: string, size: number, result: ParseResult): UploadedFile => ({
  ...result,
  id: crypto.randomUUID(),
  name,
  notChecked: false,
  size,
  uploadedAt: new Date().toISOString(),
});

export const readResultFiles = async (files: ReadonlyArray<File>): Promise<Array<UploadedFile>> => {
  const uploaded: Array<UploadedFile> = [];
  for (const file of files) {
    const result =
      file.size > maxFileBytes
        ? {
            errors: [
              `File is larger than ${maxFileBytes / 1024 / 1024} MB; split it and upload the parts`,
            ],
            failed: 1,
            records: [],
            skipped: 0,
          }
        : parseTruffleHogText(await file.text());
    uploaded.push(toUpload(file.name, file.size, result));
  }
  return uploaded;
};

export const sampleFile = (): UploadedFile => {
  const text = createSampleFile(240, 7);
  return {
    ...toUpload("sample-trufflehog.json", text.length, parseTruffleHogText(text)),
    sample: true,
  };
};

export const describeUpload = (file: UploadedFile): string => {
  if (file.records.length === 0) {
    const reason = file.errors[0] ?? "no TruffleHog results found";
    return `${file.name}: ${reason}. Expected the output of \`trufflehog … --json\`.`;
  }
  const problems = file.failed > 0 ? `, ${plural(file.failed, "problem line")}` : "";
  return `${file.name}: ${plural(file.records.length, "result")}${problems}`;
};

/** Uploads are never persisted, so leaving the page loses them. */
export const useLeaveWarning = (hasData: boolean) => {
  useEffect(() => {
    if (!hasData) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasData]);
};

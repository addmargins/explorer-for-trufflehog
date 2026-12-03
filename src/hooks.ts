import { useEffect } from "react";
import { plural } from "./components/common.tsx";
import { parseTruffleHogText } from "./lib/parse.ts";
import { lacksVerification } from "./lib/normalize.ts";
import { createSampleFile } from "./lib/sample.ts";
import type { UploadedFile } from "./lib/types.ts";

export type Notify = (message: string, tone?: "error" | "info") => void;

/** Larger files would freeze the tab: the whole text has to sit in memory to be parsed. */
const maxFileBytes = 512 * 1024 * 1024;

const tooLarge = (file: File): UploadedFile => ({
  errors: [`File is larger than ${maxFileBytes / 1024 / 1024} MB; split it and upload the parts`],
  id: crypto.randomUUID(),
  name: file.name,
  notChecked: false,
  records: [],
  size: file.size,
  skipped: 0,
  uploadedAt: new Date().toISOString(),
});

const toUpload = (name: string, size: number, text: string): UploadedFile => {
  const result = parseTruffleHogText(text);
  return {
    ...result,
    id: crypto.randomUUID(),
    name,
    notChecked: lacksVerification(result.records),
    size,
    uploadedAt: new Date().toISOString(),
  };
};

/** The file text is dropped as soon as it is parsed and masked. */
export const readResultFiles = async (files: ReadonlyArray<File>): Promise<Array<UploadedFile>> => {
  const uploaded: Array<UploadedFile> = [];
  for (const file of files) {
    if (file.size > maxFileBytes) {
      uploaded.push(tooLarge(file));
      continue;
    }
    uploaded.push(toUpload(file.name, file.size, await file.text()));
  }
  return uploaded;
};

export const sampleFile = (): UploadedFile => {
  const text = createSampleFile(240, 7);
  return toUpload("sample-trufflehog.json", text.length, text);
};

export const describeUpload = (file: UploadedFile): string => {
  if (file.records.length === 0) {
    const reason = file.errors[0] ?? "no TruffleHog results found";
    return `${file.name}: ${reason}. Expected the output of \`trufflehog … --json\`.`;
  }
  const problems = file.errors.length > 0 ? `, ${plural(file.errors.length, "problem line")}` : "";
  return `${file.name}: ${plural(file.records.length, "result")}${problems}`;
};

/** Nothing is stored: leaving the page drops the uploads, so ask first. */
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

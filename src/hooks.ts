import { useEffect } from "react";
import { plural } from "./components/common.tsx";
import { type ParseResult, parseTruffleHogText } from "./lib/parse.ts";
import { parseFile, unreadable } from "./lib/parse-file.ts";
import { createSampleFile } from "./lib/sample.ts";
import type { UploadedFile } from "./lib/types.ts";

export type Notify = (message: string, tone?: "error" | "info") => number;

const maxFileBytes = 512 * 1024 * 1024;

const toUpload = (
  name: string,
  size: number,
  result: ParseResult,
  uploadedAt = Date.now(),
): UploadedFile => ({
  ...result,
  id: crypto.randomUUID(),
  name,
  notChecked: false,
  size,
  uploadedAt: new Date(uploadedAt).toISOString(),
});

export const readResultFiles = (files: ReadonlyArray<File>, signal?: AbortSignal) => {
  const now = Date.now();
  return Promise.all(
    files.map(async (file, index) => {
      const result =
        file.size > maxFileBytes
          ? unreadable(
              `File is larger than ${maxFileBytes / 1024 / 1024} MB; split it and upload the parts`,
            )
          : await parseFile(file, now, signal);
      return toUpload(file.name, file.size, result, now + index);
    }),
  );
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
    if (file.unreadable) {
      return `${file.name}: ${reason}.`;
    }
    return `${file.name}: ${reason}. Expected the output of \`trufflehog … --json\`.`;
  }
  const problems = file.failed > 0 ? `, ${plural(file.failed, "problem line")}` : "";
  return `${file.name}: ${plural(file.records.length, "result")}${problems}`;
};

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

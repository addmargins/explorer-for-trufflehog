import { type RefObject, useEffect, useState } from "react";
import { plural } from "./components/common.tsx";
import { type ParseResult, parseTruffleHogText } from "./lib/parse.ts";
import { parseFile, unreadable } from "./lib/parse-file.ts";
import { createSampleFile } from "./lib/sample.ts";
import { revealBidiControls } from "./lib/sanitize.ts";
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
  name: revealBidiControls(name),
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

export type UploadStatus = "failed" | "partial" | "duplicate" | "loaded";

export interface UploadRow {
  name: string;
  status: UploadStatus;
  detail: string;
  expectsScan?: true;
}

export interface UploadReport {
  rows: Array<UploadRow>;
  fileIds: Array<string>;
  results: number;
  sampleRemoved: boolean;
}

const failure = (file: UploadedFile): Omit<UploadRow, "name" | "status"> => {
  if (file.size === 0) {
    return { detail: "The file is empty (0 bytes)." };
  }
  if (file.unreadable) {
    return { detail: `${file.errors[0] ?? "Could not read the file"}.` };
  }
  if (file.failed > 0) {
    return { detail: `${file.errors[0] ?? "Not valid JSON"}.`, expectsScan: true };
  }
  if (file.ignored > 0) {
    return { detail: "Valid JSON, but none of it is a TruffleHog result.", expectsScan: true };
  }
  if (file.skipped > 0) {
    return {
      detail: `No TruffleHog results, only ${plural(file.skipped, "log or text line")}.`,
      expectsScan: true,
    };
  }
  return { detail: "The file has no content." };
};

export const classifyUpload = (file: UploadedFile): UploadRow => {
  if (file.records.length === 0) {
    return { name: file.name, status: "failed", ...failure(file) };
  }
  const logLines = file.skipped - file.ignored;
  const skipped = [
    file.failed > 0 ? `${plural(file.failed, "broken line")} (${file.errors[0]})` : "",
    file.ignored > 0
      ? `${plural(file.ignored, "JSON line")} that ${file.ignored === 1 ? "is" : "are"} not a TruffleHog result`
      : "",
    logLines > 0 ? plural(logLines, "log or text line") : "",
  ].filter((part) => part !== "");
  const results = plural(file.records.length, "result");
  return {
    detail: skipped.length === 0 ? results : `${results}. Skipped ${skipped.join(", ")}.`,
    name: file.name,
    status: file.failed > 0 || file.ignored > 0 ? "partial" : "loaded",
  };
};

const statusOrder: Array<UploadStatus> = ["failed", "partial", "duplicate", "loaded"];

export const buildUploadReport = (
  uploaded: ReadonlyArray<UploadedFile>,
  duplicates: ReadonlyArray<string>,
  sampleRemoved: boolean,
): UploadReport => {
  const loaded = uploaded.filter((file) => file.records.length > 0);
  const rows = [
    ...uploaded.map(classifyUpload),
    ...duplicates.map((name): UploadRow => ({
      detail: "Already loaded.",
      name,
      status: "duplicate",
    })),
  ];
  return {
    fileIds: loaded.map((file) => file.id),
    results: loaded.reduce((total, file) => total + file.records.length, 0),
    rows: rows.toSorted((a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status)),
    sampleRemoved,
  };
};

export const needsAttention = (report: UploadReport) =>
  report.rows.some((row) => row.status === "failed" || row.status === "partial");

const were = (count: number) => (count === 1 ? "was" : "were");

const countOf = (report: UploadReport, status: UploadStatus) =>
  report.rows.filter((row) => row.status === status).length;

const titleOf = (report: UploadReport, files: number, loaded: number) => {
  const results = plural(report.results, "result");
  const first = report.rows[0]?.name ?? "the file";
  if (files === 1) {
    return loaded === 1 ? `Loaded ${first}: ${results}` : `Could not load ${first}`;
  }
  return loaded === 0
    ? `Could not load ${plural(files, "file")}`
    : `${loaded} of ${plural(files, "file")} loaded · ${results}`;
};

export const summarizeUploadReport = (report: UploadReport, shown: number) => {
  const failed = countOf(report, "failed");
  const partial = countOf(report, "partial");
  const duplicates = countOf(report, "duplicate");
  const files = report.rows.length - duplicates;
  const loaded = files - failed;
  const hidden = report.results - shown;
  return {
    failed,
    hidden,
    notes: [
      failed > 0 && loaded > 0 ? `${plural(failed, "file")} ${were(failed)} not loaded.` : "",
      partial > 0 ? `${plural(partial, "file")} loaded with skipped lines.` : "",
      duplicates > 0 ? `${plural(duplicates, "file")} ${were(duplicates)} already loaded.` : "",
      report.sampleRemoved ? "Sample data was removed so it does not mix with your scan." : "",
      hidden > 0
        ? `${shown} of ${plural(report.results, "result")} match the current scope and filters.`
        : "",
    ]
      .filter((note) => note !== "")
      .join(" "),
    showRows: failed + partial + duplicates > 0 || files > 1,
    title: titleOf(report, files, loaded),
    tone: loaded === 0 ? "all-failed" : failed + partial > 0 ? "attention" : "",
  };
};

export const describeLoaded = (report: UploadReport): string => {
  const loaded = report.rows.filter((row) => row.status === "loaded");
  const duplicates = report.rows.length - loaded.length;
  const results = plural(report.results, "result");
  return [
    loaded.length === 0
      ? duplicates === 1
        ? `${report.rows[0]?.name ?? "This file"} is already loaded; nothing was added.`
        : `These ${duplicates} files are already loaded; nothing was added.`
      : loaded.length === 1
        ? `Loaded ${loaded[0]?.name ?? "1 file"}: ${results}.`
        : `Loaded ${loaded.length} files: ${results}.`,
    loaded.length > 0 && duplicates > 0
      ? `Skipped ${plural(duplicates, "file")} already loaded.`
      : "",
    report.sampleRemoved ? "Sample data removed." : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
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

export const useDropzone = (onFiles: (files: Array<File>) => void) => {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onEnter = (event: DragEvent) => {
      if (hasFiles(event)) {
        depth += 1;
        setDragging(true);
      }
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setDragging(false);
      }
    };
    const onOver = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
      }
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      depth = 0;
      setDragging(false);
      onFiles([...(event.dataTransfer?.files ?? [])]);
    };
    const listeners = { dragenter: onEnter, dragleave: onLeave, dragover: onOver, drop: onDrop };
    for (const [type, listener] of Object.entries(listeners)) {
      window.addEventListener(type, listener as EventListener);
    }
    return () => {
      for (const [type, listener] of Object.entries(listeners)) {
        window.removeEventListener(type, listener as EventListener);
      }
    };
  }, [onFiles]);
  return dragging;
};

export const useGlobalKeys = (search: RefObject<HTMLInputElement | null>) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      if (event.key === "/" && !typing && search.current && !search.current.closest("[inert]")) {
        event.preventDefault();
        search.current.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [search]);
};

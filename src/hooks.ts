import { type Dispatch, useEffect, useRef, useState } from "react";
import { downloadText, timestampForFile } from "./lib/export.ts";
import { parseTruffleHogText } from "./lib/parse.ts";
import { lacksVerification } from "./lib/normalize.ts";
import { createSampleFile } from "./lib/sample.ts";
import {
  clearStoredSession,
  createSession,
  loadStoredSession,
  parseReviews,
  parseSession,
  readAutosavePreference,
  saveStoredSession,
  serializeReviews,
  writeAutosavePreference,
} from "./lib/session.ts";
import type { UploadedFile } from "./lib/types.ts";
import type { Action, State } from "./state.ts";

export type Notify = (message: string, tone?: "error" | "info") => void;

const errorMessage = (error: unknown): string =>
  typeof error === "object" &&
  error !== null &&
  "message" in error &&
  typeof error.message === "string"
    ? error.message
    : String(error);

/** Larger files would freeze the tab: the whole text has to sit in memory to be parsed. */
const maxFileBytes = 512 * 1024 * 1024;

const tooLarge = (file: File): UploadedFile => ({
  errors: [`File is larger than ${maxFileBytes / 1024 / 1024} MB; split it and upload the parts.`],
  id: crypto.randomUUID(),
  name: file.name,
  notChecked: false,
  records: [],
  size: file.size,
  skipped: 0,
  uploadedAt: new Date().toISOString(),
});

/** Reads files one by one. The file text is dropped as soon as it is parsed and masked. */
export const readResultFiles = async (files: ReadonlyArray<File>): Promise<Array<UploadedFile>> => {
  const uploaded: Array<UploadedFile> = [];
  for (const file of files) {
    if (file.size > maxFileBytes) {
      uploaded.push(tooLarge(file));
      continue;
    }
    const result = parseTruffleHogText(await file.text());
    uploaded.push({
      ...result,
      id: crypto.randomUUID(),
      notChecked: lacksVerification(result.records),
      name: file.name,
      size: file.size,
      uploadedAt: new Date().toISOString(),
    });
  }
  return uploaded;
};

export const sampleFile = (): UploadedFile => {
  const text = createSampleFile(240, 7);
  const result = parseTruffleHogText(text);
  return {
    ...result,
    id: crypto.randomUUID(),
    notChecked: lacksVerification(result.records),
    name: "sample-trufflehog.json",
    size: text.length,
    uploadedAt: new Date().toISOString(),
  };
};

export const describeUpload = (files: ReadonlyArray<UploadedFile>): string =>
  files
    .map((file) => {
      const problems = file.errors.length > 0 ? `, ${file.errors.length} problem lines` : "";
      return `${file.name}: ${file.records.length} results${problems}`;
    })
    .join(" · ");

/** Opt-in autosave to IndexedDB, plus a leave-page warning when nothing is saved. */
export const useAutosave = (state: State, dispatch: Dispatch<Action>, notify: Notify) => {
  const [autosave, setAutosaveState] = useState(readAutosavePreference);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current || !autosave) {
      loaded.current = true;
      return;
    }
    loaded.current = true;
    loadStoredSession()
      .then((session) => session && dispatch({ session, type: "restore" }))
      .catch((error: unknown) =>
        notify(`Could not load the saved session: ${errorMessage(error)}`, "error"),
      );
  }, [autosave, dispatch, notify]);

  useEffect(() => {
    if (!autosave) {
      return;
    }
    const timer = setTimeout(() => {
      saveStoredSession(createSession(state)).catch((error: unknown) =>
        notify(`Autosave failed: ${errorMessage(error)}`, "error"),
      );
    }, 800);
    return () => clearTimeout(timer);
  }, [autosave, notify, state]);

  useEffect(() => {
    if (autosave || state.files.length === 0) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [autosave, state.files.length]);

  const setAutosave = (enabled: boolean) => {
    writeAutosavePreference(enabled);
    setAutosaveState(enabled);
    if (!enabled) {
      clearStoredSession().catch(() => undefined);
    }
  };
  return { autosave, setAutosave };
};

export const sessionActions = (state: State, dispatch: Dispatch<Action>, notify: Notify) => ({
  backup: () => {
    downloadText(
      `trufflehog-explorer-session-${timestampForFile()}.json`,
      JSON.stringify(createSession(state)),
      "application/json",
    );
  },
  clear: () => {
    dispatch({ type: "clear" });
    clearStoredSession().catch(() => undefined);
    notify("All data cleared from this page and from browser storage.");
  },
  exportReviews: () => {
    downloadText(
      `trufflehog-explorer-reviews-${timestampForFile()}.json`,
      serializeReviews(state.reviews),
      "application/json",
    );
  },
  importReviews: (file: File) => {
    file
      .text()
      .then((text) => {
        const reviews = parseReviews(text);
        dispatch({ reviews, type: "mergeReviews" });
        notify(`Merged ${Object.keys(reviews).length} reviews.`);
      })
      .catch((error: unknown) => notify(errorMessage(error), "error"));
  },
  restore: (file: File) => {
    file
      .text()
      .then((text) => {
        const session = parseSession(text);
        dispatch({ session, type: "restore" });
        notify(
          `Restored ${session.files.length} files and ${Object.keys(session.reviews).length} reviews.`,
        );
      })
      .catch((error: unknown) => notify(errorMessage(error), "error"));
  },
});

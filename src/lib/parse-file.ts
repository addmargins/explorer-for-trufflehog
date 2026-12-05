import ParseWorker from "./parse.worker.ts?worker&inline";
import { type ParseResult, parseTruffleHogText } from "./parse.ts";
import { sessionSalt } from "./sanitize.ts";
import type { MaskedRecord, PreparedOccurrence } from "./types.ts";

export type ParseReply =
  | { type: "ready" | "progress" | "failed" }
  | { type: "records"; records: Array<Required<MaskedRecord>> }
  | ({ type: "done" } & Omit<ParseResult, "records">);

const tickMs = 5000;
const unreadableError = "Could not read the file";
const poolSize = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
const maxBytesInFlight = 256 * 1024 * 1024;
const waiting: Array<{ pickedAt: number; size: number; start: () => void }> = [];
let running = 0;
let bytesInFlight = 0;
let workersBlocked = false;
let workersStarted = false;

// Cloned strings arrive un-interned and compare slower; an object key makes V8 intern one.
const internShort = (
  target: PreparedOccurrence | Record<string, string>,
  shared: Map<string, string>,
) => {
  for (const [key, value] of Object.entries(target)) {
    if (typeof value === "string" && value.length <= 128) {
      if (!shared.has(value)) {
        shared.set(value, Object.keys({ [value]: 0 })[0] ?? value);
      }
      Reflect.set(target, key, shared.get(value));
    }
  }
};

export const unreadable = (error: string): ParseResult => ({
  errors: [error],
  failed: 1,
  ignored: 0,
  records: [],
  skipped: 0,
  unreadable: true,
});

const parseInWorker = (file: File, signal?: AbortSignal) =>
  new Promise<ParseResult | null>((settle) => {
    let worker: Worker;
    try {
      worker = new ParseWorker();
    } catch {
      workersBlocked = true;
      settle(null);
      return;
    }
    let started = false;
    let visibleQuietMs = 0;
    const records: Array<MaskedRecord> = [];
    const shared = new Map<string, string>();
    const finish = (result: ParseResult | null) => {
      clearInterval(watch);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      settle(result);
    };
    const abort = () => finish(null);
    const fallBack = (block: boolean) => {
      workersBlocked ||= block;
      finish(null);
    };
    signal?.addEventListener("abort", abort);
    const watch = setInterval(() => {
      visibleQuietMs += document.hidden ? 0 : tickMs;
      if (!started && visibleQuietMs >= 10_000) {
        fallBack(!workersStarted);
      } else if (visibleQuietMs >= 60_000) {
        finish(unreadable("A line took over a minute to read, so reading stopped"));
      }
    }, tickMs);
    const broken = () => (started ? finish(unreadable(unreadableError)) : fallBack(true));
    worker.addEventListener("message", ({ data }: MessageEvent<ParseReply>) => {
      if (!workersStarted) {
        workersStarted = true;
        queueMicrotask(startWaiting);
      }
      started = true;
      visibleQuietMs = 0;
      try {
        if (data.type === "records") {
          for (const { prepared } of data.records) {
            internShort(prepared, shared);
            internShort(prepared.fields, shared);
          }
          records.push(...data.records);
        } else if (data.type === "done") {
          const { errors, failed, ignored, skipped } = data;
          finish({ errors, failed, ignored, records, skipped });
        } else if (data.type === "failed") {
          finish(unreadable(unreadableError));
        }
      } catch {
        fallBack(false);
      }
    });
    worker.addEventListener("error", broken);
    worker.addEventListener("messageerror", broken);
    try {
      worker.postMessage({ file, salt: sessionSalt });
    } catch {
      fallBack(false);
    }
  });

const startWaiting = () => {
  waiting.sort((a, b) => a.pickedAt - b.pickedAt || b.size - a.size);
  while (running < (workersStarted && !workersBlocked ? poolSize : 1)) {
    const next = waiting[0];
    if (!next || (running > 0 && bytesInFlight + next.size > maxBytesInFlight)) {
      return;
    }
    waiting.shift();
    running += 1;
    bytesInFlight += next.size;
    next.start();
  }
};

const readOnPage = async (file: File, signal?: AbortSignal) => {
  const text = await file.text().catch(() => null);
  signal?.throwIfAborted();
  return text === null ? unreadable(unreadableError) : parseTruffleHogText(text);
};

export const parseFile = async (
  file: File,
  pickedAt = 0,
  signal?: AbortSignal,
): Promise<ParseResult> => {
  await new Promise<void>((start) => {
    waiting.push({ pickedAt, size: file.size, start });
    queueMicrotask(startWaiting);
  });
  try {
    signal?.throwIfAborted();
    const parsed = workersBlocked ? null : await parseInWorker(file, signal);
    signal?.throwIfAborted();
    return parsed ?? (await readOnPage(file, signal));
  } finally {
    running -= 1;
    bytesInFlight -= file.size;
    startWaiting();
  }
};

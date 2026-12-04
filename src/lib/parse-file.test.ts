import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { describeUpload } from "../hooks.ts";
import { buildOccurrences, prepareOccurrence } from "./normalize.ts";
import { parseTruffleHogText } from "./parse.ts";
import { adoptSessionSalt } from "./sanitize.ts";
import type { ParseResult } from "./parse.ts";
import type { ParseReply } from "./parse-file.ts";
import { createSampleFile } from "./sample.ts";
import type { MaskedRecord, UploadedFile } from "./types.ts";

type Job = { file: File; salt: string };
type Script = (
  post: (...replies: Array<ParseReply | "error">) => void,
  job: Job,
) => void | Promise<void>;

const text = `${createSampleFile(40, 3)}\nnot json\n{"DetectorName":"X","Raw":7}`;
let expected = parseTruffleHogText(text);
const parseAll: Script = async (post, { file, salt }) => {
  adoptSessionSalt(salt);
  const { records, ...totals } = parseTruffleHogText(await file.text());
  const prepared = records.map((record) => ({
    ...record,
    prepared: prepareOccurrence(record, file.name),
  }));
  post({ records: prepared, type: "records" }, { type: "done", ...totals });
};
const worker = vi.hoisted(() => ({
  jobs: [] as Array<string>,
  live: new Set<unknown>(),
  peak: 0,
  script: undefined as Script | undefined,
  started: 0,
}));

vi.mock("./parse.worker.ts?worker&inline", () => ({
  default: class extends EventTarget {
    constructor() {
      super();
      worker.started += 1;
      worker.peak = Math.max(worker.peak, worker.live.add(this).size);
    }
    postMessage(job: Job) {
      worker.jobs.push(job.file.name);
      const post = (...replies: Array<ParseReply | "error">) =>
        queueMicrotask(() => {
          for (const reply of replies) {
            const data = structuredClone(reply);
            this.dispatchEvent(
              data === "error" ? new Event("error") : new MessageEvent("message", { data }),
            );
          }
        });
      void (worker.script ?? parseAll)(post, job);
    }
    terminate() {
      worker.live.delete(this);
    }
  },
}));

const load = async () => {
  expected = (await import("./parse.ts")).parseTruffleHogText(text);
  return (await import("./parse-file.ts")).parseFile;
};
const named = (name: string, megabytes?: number) => {
  const file = new File([text], name);
  return megabytes ? Object.defineProperty(file, "size", { value: megabytes * 2 ** 20 }) : file;
};
const upload = (records: Array<MaskedRecord>, notChecked: boolean): UploadedFile => ({
  ...expected,
  id: "f",
  name: "scan.json",
  notChecked,
  records,
  size: 1,
  uploadedAt: "",
});
const describe = (result: ParseResult) => describeUpload({ ...upload([], false), ...result });
const silent: Script = () => undefined;

beforeEach(() => {
  Object.assign(worker, { jobs: [], live: new Set(), peak: 0, script: undefined, started: 0 });
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
});

afterEach(() => {
  const leftovers = { live: worker.live.size, timers: vi.getTimerCount() };
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(leftovers).toEqual({ live: 0, timers: 0 });
});

it("returns what the page would, with occurrences prepared in the worker", async () => {
  const { records, ...totals } = await (await load())(named("scan.json"));
  expect({ ...totals, records: records.map(({ prepared: _, ...record }) => record) }).toEqual(
    expected,
  );
  expect(records.every((record) => record.prepared)).toBe(true);
  for (const notChecked of [false, true]) {
    expect(buildOccurrences([upload(records, notChecked)])).toEqual(
      buildOccurrences([upload(expected.records, notChecked)]),
    );
  }
});

it("fails only the file a started worker could not read, reads unusable replies on the page, and keeps workers", async () => {
  const parseFile = await load();
  const failures: Array<Script> = [
    (post) => post({ type: "ready" }, { type: "failed" }),
    (post) => post({ type: "ready" }, "error"),
  ];
  for (const script of failures) {
    worker.script = script;
    expect(describe(await parseFile(named("scan.json")))).toBe(
      "scan.json: Could not read the file.",
    );
  }

  worker.script = (post) => post({ type: "ready" });
  vi.stubGlobal("document", { hidden: true });
  const stalled = parseFile(named("scan.json"));
  await vi.advanceTimersByTimeAsync(600_000);
  vi.stubGlobal("document", { hidden: false });
  await vi.advanceTimersByTimeAsync(55_000);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(describe(await stalled)).toBe(
    "scan.json: A line took over a minute to read, so reading stopped.",
  );

  worker.script = async (post, job) => {
    post({ type: "ready" });
    for (let beat = 0; beat < 10; beat += 1) {
      await new Promise((resume) => setTimeout(resume, 50_000));
      post({ type: "progress" });
    }
    await parseAll(post, job);
  };
  const slow = parseFile(named("scan.json"));
  await vi.advanceTimersByTimeAsync(500_000);
  expect((await slow).records).toHaveLength(expected.records.length);

  const unusable: Array<Script> = [
    (post) =>
      post(
        { type: "ready" },
        { records: [{ prepared: {} } as Required<MaskedRecord>], type: "records" },
      ),
    () => {
      throw new DOMException("Could not clone", "DataCloneError");
    },
  ];
  for (const script of unusable) {
    worker.script = script;
    expect((await parseFile(named("scan.json"))).records).toEqual(expected.records);
  }
  expect(worker.started).toBe(6);
});

it("stops starting workers once one crashes or stays silent, unless one has started before", async () => {
  for (const [script, earlier] of [
    [(post) => post("error"), 0],
    [silent, 0],
    [silent, 1],
  ] satisfies Array<[Script, number]>) {
    vi.resetModules();
    const parseFile = await load();
    if (earlier) {
      await parseFile(named("earlier.json"));
    }
    worker.script = script;
    const parsed = parseFile(named("a.json"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await parsed).records).toEqual(expected.records);
    Object.assign(worker, { script: undefined, started: 0 });
    await parseFile(named("b.json"));
    expect(worker.started).toBe(earlier);
  }
});

it("reads one file at a time on the page, and fails only a file it cannot read", async () => {
  const parseFile = await load();
  worker.script = (post) => post("error");
  let reading = 0;
  let peak = 0;
  const tracked = (name: string, readable = true) =>
    Object.assign(named(name), {
      text: async () => {
        peak = Math.max(peak, (reading += 1));
        await new Promise((resume) => setTimeout(resume, 1));
        reading -= 1;
        return readable ? text : Promise.reject(new Error("gone"));
      },
    });
  const results = Promise.all([
    parseFile(tracked("a.json")),
    parseFile(tracked("b.json", false)),
    parseFile(tracked("c.json")),
  ]);
  await vi.advanceTimersByTimeAsync(10);
  expect((await results).map((result) => result.errors)).toEqual([
    expected.errors,
    ["Could not read the file"],
    expected.errors,
  ]);
  expect(peak).toBe(1);
});

it("drops a queued file and stops a running worker when reading is stopped", async () => {
  const parseFile = await load();
  worker.script = silent;
  const [first, second] = [new AbortController(), new AbortController()];
  const running = parseFile(named("a.json"), 0, first.signal);
  const queued = parseFile(named("b.json"), 0, second.signal);
  await vi.advanceTimersByTimeAsync(0);
  second.abort();
  first.abort();
  await expect(queued).rejects.toMatchObject({ name: "AbortError" });
  await expect(running).rejects.toMatchObject({ name: "AbortError" });
  worker.script = undefined;
  await parseFile(named("c.json"));
  expect(worker.jobs).toEqual(["a.json", "c.json"]);
});

it("runs up to four at once, earlier picks then largest first, within a byte budget", async () => {
  const parseFile = await load();
  await Promise.all(
    [1, 2, 3, 4, 5, 6]
      .map((size) => parseFile(named(`${size}`, size), 1))
      .concat(parseFile(named("later", 9), 2)),
  );
  expect(worker.jobs).toEqual(["6", "5", "4", "3", "2", "1", "later"]);
  expect(worker.peak).toBe(4);

  worker.peak = 0;
  await Promise.all(["a", "b", "c"].map((name) => parseFile(named(name, 100))));
  expect(worker.peak).toBe(2);
  expect((await parseFile(named("huge", 400))).records).toHaveLength(expected.records.length);
});

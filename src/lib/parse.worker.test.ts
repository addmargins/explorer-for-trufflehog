import { afterEach, expect, it, vi } from "vite-plus/test";
import { prepareOccurrence } from "./normalize.ts";
import { parseTruffleHogText } from "./parse.ts";
import type { ParseReply } from "./parse-file.ts";
import { createSampleFile } from "./sample.ts";
import { adoptSessionSalt } from "./sanitize.ts";

const text = `${createSampleFile(600, 5)}\nnot json\n{"DetectorName":"X","Raw":7}`;

const runWorker = async (file: Pick<File, "name" | "text">) => {
  vi.resetModules();
  const replies: Array<ParseReply> = [];
  const finished = new Promise((resolve) =>
    vi.stubGlobal("postMessage", (reply: ParseReply) => {
      replies.push(structuredClone(reply));
      if (reply.type === "done" || reply.type === "failed") {
        resolve(reply);
      }
    }),
  );
  vi.stubGlobal("addEventListener", (_: string, listener: (event: MessageEvent) => void) =>
    listener(new MessageEvent("message", { data: { file, salt: "page-salt" } })),
  );
  await import("./parse.worker.ts");
  await finished;
  return replies;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("parses with the page's salt, sends records in batches of 500, and progress once a second", async () => {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 250));
  const replies = await runWorker(new File([text], "scan.json"));
  adoptSessionSalt("page-salt");
  const { records: expected, ...totals } = parseTruffleHogText(text);
  const batches = replies.flatMap((reply) => (reply.type === "records" ? [reply.records] : []));
  const progress = replies.filter((reply) => reply.type === "progress").length;

  expect(replies[0]).toEqual({ type: "ready" });
  expect(progress).toBeGreaterThan(expected.length / 5);
  expect(progress).toBeLessThan(expected.length / 3);
  expect(batches.map((batch) => batch.length)).toEqual([500, expected.length - 500]);
  expect(batches.flat()).toEqual(
    expected.map((record) => ({ ...record, prepared: prepareOccurrence(record, "scan.json") })),
  );
  expect(replies.at(-1)).toEqual({ type: "done", ...totals });
});

it("reports a file it could not read", async () => {
  const replies = await runWorker({
    name: "scan.json",
    text: () => Promise.reject(new Error("gone")),
  });
  expect(replies).toEqual([{ type: "ready" }, { type: "failed" }]);
});

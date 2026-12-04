import { prepareOccurrence } from "./normalize.ts";
import { parseTruffleHogText } from "./parse.ts";
import type { ParseReply } from "./parse-file.ts";
import { adoptSessionSalt } from "./sanitize.ts";

const reply = (message: ParseReply) => postMessage(message);

let lastProgress = 0;
const progress = () => {
  const now = performance.now();
  if (now - lastProgress >= 1000) {
    lastProgress = now;
    reply({ type: "progress" });
  }
};

addEventListener(
  "message",
  ({ data: { file, salt } }: MessageEvent<{ file: File; salt: string }>) => {
    adoptSessionSalt(salt);
    void file
      .text()
      .then((text) => {
        const { records, ...totals } = parseTruffleHogText(text, progress);
        for (let start = 0; start < records.length; start += 500) {
          const batch = records.slice(start, start + 500);
          reply({
            records: batch.map((record) => ({
              ...record,
              prepared: prepareOccurrence(record, file.name),
            })),
            type: "records",
          });
        }
        reply({ type: "done", ...totals });
      })
      .catch(() => reply({ type: "failed" }));
  },
);
reply({ type: "ready" });

import type { JsonObject } from "./types.ts";

// Secrets come from a seeded generator, so no secret-like literal sits in the source tree.

const createRandom = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

interface DetectorSpec {
  name: string;
  type: number;
  description: string;
  prefix: string;
  length: number;
  extra?: Record<string, string>;
}

const detectors: Array<DetectorSpec> = [
  {
    description: "AWS is a cloud platform. AWS credentials grant access to cloud resources.",
    extra: {
      account: "123456789012",
      arn: "arn:aws:iam::123456789012:user/ci-deployer",
      resource_type: "Access key",
    },
    length: 16,
    name: "AWS",
    prefix: ["AK", "IA"].join(""),
    type: 2,
  },
  {
    description: "GitHub is a platform for version control. GitHub tokens grant repository access.",
    extra: {
      account_type: "User",
      rotation_guide: "https://howtorotate.com/docs/tutorials/github/",
      scopes: "repo, workflow",
    },
    length: 36,
    name: "Github",
    prefix: ["gh", "p_"].join(""),
    type: 8,
  },
  {
    description: "Slack is a messaging platform. Slack tokens can read and post messages.",
    extra: { team: "acme", url: "https://acme.slack.com/" },
    length: 40,
    name: "Slack",
    prefix: ["xo", "xb-"].join(""),
    type: 9,
  },
  {
    description: "Stripe is a payments platform. Stripe keys can move money.",
    length: 24,
    name: "Stripe",
    prefix: ["sk", "_live_"].join(""),
    type: 10,
  },
  {
    description: "Private keys are used for TLS and SSH authentication.",
    length: 48,
    name: "PrivateKey",
    prefix: "-----BEGIN OPENSSH PRIVATE KEY-----\n",
    type: 1007,
  },
  {
    description: "JDBC connection strings carry database credentials.",
    length: 12,
    name: "JDBC",
    prefix: "jdbc:postgresql://db.internal:5432/app?user=app&password=",
    type: 902,
  },
  {
    description: "SendGrid is an email delivery service.",
    length: 44,
    name: "SendGrid",
    prefix: ["S", "G."].join(""),
    type: 23,
  },
  {
    description: "OpenAI provides AI models through an API.",
    length: 40,
    name: "OpenAI",
    prefix: ["sk", "-proj-"].join(""),
    type: 916,
  },
];

const orgs = ["acme-corp", "acme-labs", "payments-team"];
const repos = [
  "api-gateway",
  "web-frontend",
  "infra-terraform",
  "billing-service",
  "mobile-app",
  "data-pipeline",
];
const people = [
  "Dana Kim <dana@acme.example>",
  "Lee Jun <jun.lee@acme.example>",
  "Sam Park <sam@acme.example>",
  "ci-bot <ci@acme.example>",
  "Alex Choi <alex.choi@acme.example>",
];
const files = [
  ".env",
  "config/production.yml",
  "src/settings.py",
  "deploy/k8s/secret.yaml",
  "scripts/bootstrap.sh",
  "terraform/variables.tf",
  "docs/setup.md",
  "app/src/main/res/values/keys.xml",
];
const decoders = ["PLAIN", "PLAIN", "PLAIN", "BASE64", "UTF16", "ESCAPED_UNICODE"];

const pad = (value: number) => String(value).padStart(2, "0");

const gitTimestamp = (time: number) => {
  const date = new Date(time);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
};

const createGenerator = (seed: number) => {
  const random = createRandom(seed);
  const pickOne = <T>(items: ReadonlyArray<T>): T => items[Math.floor(random() * items.length)];
  const token = (length: number) =>
    Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
  const hex = (length: number) =>
    Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join("");
  return { hex, pickOne, random, token };
};

type Generator = ReturnType<typeof createGenerator>;

const gitMetadata = (
  gen: Generator,
  org: string,
  repo: string,
  time: number,
  scanType: number,
): JsonObject => {
  const commit = gen.hex(40);
  const file = gen.pickOne(files);
  const line = 1 + Math.floor(gen.random() * 200);
  const email = gen.pickOne(people);
  const repository = `https://github.com/${org}/${repo}.git`;
  if (scanType === 0) {
    return {
      Data: { Git: { commit, email, file, line, repository, timestamp: gitTimestamp(time) } },
    };
  }
  return {
    Data: {
      Github: {
        commit,
        email,
        file,
        line,
        link: `https://github.com/${org}/${repo}/blob/${commit}/${file}#L${line}`,
        repository,
        timestamp: gitTimestamp(time),
        username: email.split(" ")[0]?.toLowerCase() ?? "",
        visibility: Math.floor(gen.random() * 2),
      },
    },
  };
};

const otherMetadata = (gen: Generator, time: number, scanType: number): JsonObject => {
  if (scanType === 2) {
    return {
      Data: {
        Filesystem: {
          file: `/home/runner/work/${gen.pickOne(repos)}/${gen.pickOne(files)}`,
          line: 1 + Math.floor(gen.random() * 80),
        },
      },
    };
  }
  if (scanType === 3) {
    const channel = gen.pickOne(["deploys", "backend", "incident-42"]);
    return {
      Data: {
        Slack: {
          channel_id: `C0${gen.token(8).toUpperCase()}`,
          channel_name: channel,
          email: gen.pickOne(people).replaceAll(/^.*<|>$/g, ""),
          link: `https://acme.slack.com/archives/${channel}`,
          location: "message",
          timestamp: String(Math.floor(time / 1000)),
          user_id: `U0${gen.token(8).toUpperCase()}`,
          visibility: 1,
        },
      },
    };
  }
  const bucket = gen.pickOne(["acme-backups", "acme-build-artifacts"]);
  return {
    Data: {
      S3: {
        bucket,
        email: "ops@acme.example",
        file: `exports/${gen.pickOne(files)}`,
        link: `https://${bucket}.s3.amazonaws.com/exports/`,
        timestamp: new Date(time).toISOString(),
      },
    },
  };
};

const sourceFor = [
  { name: "trufflehog - git", type: 16 },
  { name: "trufflehog - github", type: 7 },
  { name: "trufflehog - filesystem", type: 15 },
  { name: "trufflehog - slack", type: 14 },
  { name: "trufflehog - s3", type: 13 },
];

const verificationFields = (gen: Generator, detector: DetectorSpec): JsonObject => {
  const roll = gen.random();
  if (roll < 0.22) {
    return { Verified: true, VerificationFromCache: gen.random() < 0.3 };
  }
  if (roll < 0.34) {
    return {
      VerificationError: `failed to verify ${detector.name} credential: Post "https://api.example.invalid": dial tcp: i/o timeout`,
      Verified: false,
      VerificationFromCache: false,
    };
  }
  return { Verified: false, VerificationFromCache: false };
};

const createRecord = (gen: Generator, now: number): JsonObject => {
  const detector = gen.pickOne(detectors);
  const scanType = Math.floor(gen.random() * 10) % 5;
  const time = now - Math.floor(gen.random() * gen.random() * 400 * 86_400_000);
  const org = gen.pickOne(orgs);
  const repo = gen.pickOne(repos);
  const secret = `${detector.prefix}${gen.token(detector.length)}`;
  const id = detector.name === "AWS" ? `${detector.prefix}${gen.token(16).toUpperCase()}` : "";
  const metadata =
    scanType < 2 ? gitMetadata(gen, org, repo, time, scanType) : otherMetadata(gen, time, scanType);
  const source = sourceFor[scanType] ?? { name: "trufflehog", type: 44 };
  const isKey = detector.name === "PrivateKey";
  return {
    DecoderName: gen.pickOne(decoders),
    DetectorDescription: detector.description,
    DetectorName: detector.name,
    DetectorType: detector.type,
    ExtraData: detector.extra ?? null,
    Raw: id || secret,
    RawV2: id ? `${id}:${secret}` : "",
    Redacted: id || `${secret.slice(0, 6)}********`,
    SecretParts: id ? { key: id, secret } : null,
    SourceID: 1 + scanType,
    SourceMetadata: metadata,
    SourceName: source.name,
    SourceType: source.type,
    StructuredData: isKey
      ? {
          github_ssh_key: [
            { public_key_fingerprint: `SHA256:${gen.token(43)}`, user: "acme-deploy" },
          ],
          tls_private_key: [],
        }
      : null,
    ...verificationFields(gen, detector),
  };
};

export const createSampleFile = (count: number, seed: number, now = Date.now()): string => {
  const gen = createGenerator(seed);
  const records = Array.from({ length: count }, () => createRecord(gen, now));
  const rescannedDuplicates = records.slice(0, Math.floor(count / 12));
  // The same secret copied into other repositories, as happens with a shared deploy key.
  const copies = records
    .filter((record) => record.Verified === true)
    .slice(0, 6)
    .map((record) => {
      const { SourceID, SourceMetadata, SourceName, SourceType } = createRecord(gen, now);
      return { ...record, SourceID, SourceMetadata, SourceName, SourceType };
    });
  const log = {
    level: "info-0",
    logger: "trufflehog",
    msg: "finished scanning",
    ts: new Date(now).toISOString(),
  };
  return [...records, ...rescannedDuplicates, ...copies, log]
    .map((record) => JSON.stringify(record))
    .join("\n");
};

import { z } from "zod";
import type { Json } from "./types.ts";

// Independent description of the JSON objects `trufflehog --json` prints, one per line.
// Written from observed output; no TruffleHog code is used or copied.
// Objects are loose: fields TruffleHog adds later are kept and shown in the field explorer.

export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonSchema),
    z.record(z.string(), jsonSchema),
  ]),
);

const stringMap = z.record(z.string(), z.string()).nullish();

const tlsPrivateKey = z.looseObject({
  certificate_fingerprint: z.string().optional(),
  expiration_timestamp: z.number().optional(),
  verification_url: z.string().optional(),
});

const githubSshKey = z.looseObject({
  public_key_fingerprint: z.string().optional(),
  user: z.string().optional(),
});

export const structuredDataSchema = z.looseObject({
  github_ssh_key: z.array(githubSshKey).nullish(),
  tls_private_key: z.array(tlsPrivateKey).nullish(),
});

/** `{"Data": {"<SourceKind>": {...source specific fields...}}}` */
export const sourceMetadataSchema = z.looseObject({
  Data: z.record(z.string(), jsonSchema).nullish(),
});

export const findingSchema = z
  .looseObject({
    DecoderName: z.string().optional(),
    DetectorDescription: z.string().optional(),
    DetectorName: z.string().optional(),
    DetectorType: z.number().optional(),
    ExtraData: stringMap,
    Raw: z.string().optional(),
    RawV2: z.string().optional(),
    Redacted: z.string().optional(),
    SecretParts: stringMap,
    SourceID: z.number().optional(),
    SourceMetadata: sourceMetadataSchema.nullish(),
    SourceName: z.string().optional(),
    SourceType: z.number().optional(),
    StructuredData: structuredDataSchema.nullish(),
    VerificationError: z.string().optional(),
    VerificationFromCache: z.boolean().optional(),
    Verified: z.boolean().optional(),
  })
  .refine((value) => value.DetectorName !== undefined || value.DetectorType !== undefined, {
    message: "missing DetectorName and DetectorType",
  })
  .refine(
    (value) =>
      value.SourceMetadata !== undefined ||
      value.SourceType !== undefined ||
      value.SourceName !== undefined,
    { message: "missing SourceMetadata, SourceType and SourceName" },
  );

export type TruffleHogFinding = z.infer<typeof findingSchema>;

export const describeIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) {
    return "does not match the TruffleHog result schema";
  }
  const path = issue.path.map(String).join(".");
  return path === "" ? issue.message : `${path}: ${issue.message}`;
};

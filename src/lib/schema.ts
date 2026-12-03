import { z } from "zod";

// Written from observed `--json` output; no TruffleHog code is used or copied. Loose, so fields
// TruffleHog adds later are kept and shown in the field explorer.

// Any JSON: one odd-shaped field must not drop the whole result. Sanitizing handles every shape.
const anyJson = z.json().nullish();

const tlsPrivateKey = z.looseObject({
  certificate_fingerprint: z.string().optional(),
  expiration_timestamp: z.number().optional(),
  verification_url: z.string().optional(),
});

const githubSshKey = z.looseObject({
  public_key_fingerprint: z.string().optional(),
  user: z.string().optional(),
});

const structuredDataSchema = z.looseObject({
  github_ssh_key: z.array(githubSshKey).nullish(),
  tls_private_key: z.array(tlsPrivateKey).nullish(),
});

/** `{"Data": {"<SourceKind>": {...source specific fields...}}}` */
const sourceMetadataSchema = z.looseObject({
  Data: z.record(z.string(), z.json()).nullish(),
});

export const findingSchema = z
  .looseObject({
    DecoderName: z.string().optional(),
    DetectorDescription: z.string().optional(),
    DetectorName: z.string().optional(),
    DetectorType: z.number().optional(),
    ExtraData: anyJson,
    Raw: z.string().optional(),
    RawV2: z.string().optional(),
    Redacted: z.string().optional(),
    SecretParts: anyJson,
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

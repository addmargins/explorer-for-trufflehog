// `--json` writes SourceType as a number. These are our display labels for those numbers.
const sourceTypeNames = [
  "Azure Storage",
  "Bitbucket",
  "CircleCI",
  "Confluence",
  "Docker",
  "ECR",
  "GCS",
  "GitHub",
  "Public Git",
  "GitLab",
  "Jira",
  "NPM (unauthenticated packages)",
  "PyPI (unauthenticated packages)",
  "S3",
  "Slack",
  "Filesystem",
  "Git",
  "Test",
  "S3 (unauthenticated)",
  "GitHub (unauthenticated org)",
  "Buildkite",
  "Gerrit",
  "Jenkins",
  "Teams",
  "JFrog Artifactory",
  "Syslog",
  "Public event monitoring",
  "Slack realtime",
  "Google Drive",
  "SharePoint",
  "GCS (unauthenticated)",
  "Azure Repos",
  "Travis CI",
  "Postman",
  "Webhook",
  "Elasticsearch",
  "Hugging Face",
  "GitHub (experimental)",
  "Sentry",
  "GitHub realtime",
  "Stdin",
  "Slack continuous",
  "JSON enumerator",
  "AWS Secrets Manager",
  "Generic",
];

export const sourceTypeLabel = (id: number | null): string => {
  if (id === null) {
    return "";
  }
  return sourceTypeNames[id] ?? `Source type ${id}`;
};

// `visibility` numbers in source metadata.
const visibilityNames = ["public", "private", "shared", "unknown"];

// Postman `location_type` numbers, with our own labels.
const postmanLocationNames = [
  "unknown",
  "request query parameter",
  "request authorization",
  "request header",
  "request body (form data)",
  "request body (raw)",
  "request body (URL encoded)",
  "request body (GraphQL)",
  "request script",
  "request URL",
  "environment variable",
  "folder authorization",
  "folder script",
  "collection script",
  "collection variable",
  "collection authorization",
  "response body",
  "response header",
];

/** Turns numeric proto enums inside SourceMetadata into their names. */
export const metadataEnumLabel = (key: string, value: number): string | null => {
  if (key === "visibility") {
    return visibilityNames[value] ?? null;
  }
  if (key === "location_type") {
    return postmanLocationNames[value] ?? null;
  }
  return null;
};

/** TruffleHog's own words, as in `--results=verified,unknown,unverified`. */
export const verificationLabels = {
  not_checked: "Not checked",
  unknown: "Unknown",
  unverified: "Unverified",
  verified: "Verified",
} as const;

export const verificationHelp = {
  not_checked:
    "Scanned without verification (--no-verification): TruffleHog did not check this secret.",
  unknown: "TruffleHog tried to verify the secret, but verification failed with an error.",
  unverified:
    "Detected, not confirmed valid. It may be invalid or expired, or verification was off.",
  verified: "Confirmed valid by the provider's API: a live secret.",
} as const;

export const reviewLabels = {
  confirmed: "Confirmed",
  open: "Needs review",
  rejected: "Rejected",
  revoked: "Revoked",
} as const;

export const rejectReasonLabels = {
  example: "Example / documentation",
  not_a_secret: "Not a secret",
  other: "Other",
  test_data: "Test data",
} as const;

const sourceTypeNamesByJsonNumber = [
  "AZURE_STORAGE",
  "BITBUCKET",
  "CIRCLECI",
  "CONFLUENCE",
  "DOCKER",
  "ECR",
  "GCS",
  "GITHUB",
  "PUBLIC_GIT",
  "GITLAB",
  "JIRA",
  "NPM_UNAUTHD_PACKAGES",
  "PYPI_UNAUTHD_PACKAGES",
  "S3",
  "SLACK",
  "FILESYSTEM",
  "GIT",
  "TEST",
  "S3_UNAUTHED",
  "GITHUB_UNAUTHENTICATED_ORG",
  "BUILDKITE",
  "GERRIT",
  "JENKINS",
  "TEAMS",
  "JFROG_ARTIFACTORY",
  "SYSLOG",
  "PUBLIC_EVENT_MONITORING",
  "SLACK_REALTIME",
  "GOOGLE_DRIVE",
  "SHAREPOINT",
  "GCS_UNAUTHED",
  "AZURE_REPOS",
  "TRAVISCI",
  "POSTMAN",
  "WEBHOOK",
  "ELASTICSEARCH",
  "HUGGINGFACE",
  "GITHUB_EXPERIMENTAL",
  "SENTRY",
  "GITHUB_REALTIME",
  "STDIN",
  "SLACK_CONTINUOUS",
  "JSON_ENUMERATOR",
  "AWS_SECRETS_MANAGER",
  "GENERIC",
];

export const sourceTypeLabel = (id: number | null): string => {
  if (id === null) {
    return "";
  }
  return sourceTypeNamesByJsonNumber[id] ?? `SOURCE_TYPE_${id}`;
};

const visibilityLabels = ["public", "private", "shared", "unknown"];

const postmanLocationTypeLabels = [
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

export const metadataEnumLabel = (key: string, value: number): string | null => {
  if (key === "visibility") {
    return visibilityLabels[value] ?? null;
  }
  if (key === "location_type") {
    return postmanLocationTypeLabels[value] ?? null;
  }
  return null;
};

export const verificationOrder = [
  "verified",
  "unknown",
  "verification_skipped",
  "unverified",
] as const;

export const verificationLabels = {
  verification_skipped: "Verification skipped",
  unknown: "Unknown",
  unverified: "Unverified",
  verified: "Verified",
} as const;

export const verificationHelp = {
  verification_skipped: "TruffleHog ran with --no-verification, so it did not check this secret.",
  unknown: "TruffleHog tried to verify the secret, but verification failed with an error.",
  unverified:
    "TruffleHog checked this secret and it did not work, or its detector cannot verify it. This does not mean it is safe: review it and remove it from the code.",
  verified: "Confirmed valid by the provider's API.",
} as const;

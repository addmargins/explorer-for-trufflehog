// TruffleHog's SourceType enum names without the SOURCE_TYPE_ prefix, indexed by the number
// `--json` writes.
const sourceTypeNames = [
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
  return sourceTypeNames[id] ?? `SOURCE_TYPE_${id}`;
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
  verified: "Confirmed valid by the provider's API.",
} as const;

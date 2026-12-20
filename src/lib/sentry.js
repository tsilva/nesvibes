import { PUBLIC_SENTRY_DSN, PUBLIC_SENTRY_ENABLED } from "$app/env/public";
import { DEFAULT_SENTRY_DSN } from "#lib/sentry-project.js";

function parseBoolean(value) {
  if (!value) {
    return null;
  }

  const normalizedValue = value.trim().toLowerCase();

  if (["1", "true", "yes", "on"].includes(normalizedValue)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalizedValue)) {
    return false;
  }

  return null;
}

export function getDefaultSentryDsn() {
  const dsn = PUBLIC_SENTRY_DSN?.trim();
  return dsn ? dsn : DEFAULT_SENTRY_DSN;
}

export function isSentryEnabled() {
  const explicitFlag = parseBoolean(PUBLIC_SENTRY_ENABLED);

  if (explicitFlag !== null) {
    return explicitFlag;
  }

  return import.meta.env.PROD;
}

export function createSentryOptions(dsn, enabled = isSentryEnabled()) {
  if (!dsn) {
    return null;
  }

  return {
    dsn,
    enabled,
    release: import.meta.env.VITE_SENTRY_RELEASE,
    tracesSampleRate: 0.1,
    enableLogs: true,
    sendDefaultPii: true,
  };
}

export function getSentryOptions() {
  return createSentryOptions(getDefaultSentryDsn());
}

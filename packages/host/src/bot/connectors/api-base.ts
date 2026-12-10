/**
 * Base URLs of the cloud APIs the Bot connectors call: an explicit override,
 * else the service's `QIANJI_*_API_BASE` environment variable, else the public
 * endpoint. Blank values are ignored and trailing slashes removed.
 */
const CLOUD_APIS = {
  github: { env: "QIANJI_GITHUB_API_BASE", url: "https://api.github.com" },
  gmail: { env: "QIANJI_GMAIL_API_BASE", url: "https://gmail.googleapis.com/gmail/v1" },
  calendar: { env: "QIANJI_CALENDAR_API_BASE", url: "https://www.googleapis.com/calendar/v3" },
  drive: { env: "QIANJI_DRIVE_API_BASE", url: "https://www.googleapis.com/drive/v3" },
  notion: { env: undefined, url: "https://api.notion.com/v1" },
} as const;

export type CloudApi = keyof typeof CLOUD_APIS;

export function cloudApiBase(api: CloudApi, override?: string, env: NodeJS.ProcessEnv = process.env): string {
  const { env: variable, url } = CLOUD_APIS[api];
  const fromEnv = variable === undefined ? undefined : env[variable]?.trim();
  return (override?.trim() || fromEnv || url).replace(/\/+$/, "");
}

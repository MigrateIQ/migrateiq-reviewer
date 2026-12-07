export interface Env {
  /** Shared secret configured in the GitHub App webhook settings. */
  WEBHOOK_SECRET: string;
  /** Login of the bot user that appears in the Reviewers list. */
  BOT_LOGIN?: string;
  /** GitHub App ID (General page of the App settings). */
  APP_ID?: string;
  /** GitHub App private key, PEM text (PKCS#1 or PKCS#8). */
  PRIVATE_KEY?: string;
  /** Set to "1" to include reviewable file names in logs. Off by default. */
  DEBUG_FILES?: string;
}

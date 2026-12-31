export interface Env {
  /** Optional KV namespace used to ignore redelivered webhooks. No binding means no dedupe. */
  DEDUPE?: KVNamespace;
  /** Shared secret configured in the GitHub App webhook settings. */
  WEBHOOK_SECRET: string;
  /** Login of the bot user that appears in the Reviewers list. */
  BOT_LOGIN?: string;
  /** GitHub App ID (General page of the App settings). */
  APP_ID?: string;
  /** GitHub App private key, PEM text (PKCS#1 or PKCS#8). */
  PRIVATE_KEY?: string;
  /** Groq API key (Worker secret). Tried first when set. */
  GROQ_API_KEY?: string;
  /** Groq model name override. */
  GROQ_MODEL?: string;
  /** Google AI Studio API key for Gemini (Worker secret). */
  GEMINI_API_KEY?: string;
  /** Gemini model name override. */
  GEMINI_MODEL?: string;
  /** OpenRouter API key (Worker secret). */
  OPENROUTER_API_KEY?: string;
  /** OpenRouter model name override. */
  OPENROUTER_MODEL?: string;
  /** Comma-separated provider names in fallback order, for example "gemini,groq". Default: groq,gemini,openrouter. */
  PROVIDER_ORDER?: string;
  /** Cap on patch characters sent to the model. */
  MAX_DIFF_CHARS?: string;
  /** Set to "1" to include reviewable file names in logs. Off by default. */
  DEBUG_FILES?: string;
}
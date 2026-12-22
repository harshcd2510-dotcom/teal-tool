import { config } from "dotenv";
import { register } from "node:module";

config({ path: ".env.local", quiet: true });

// Unit/integration fixtures must never inherit paid providers or object storage.
// Individual provider tests install explicit fake credentials and mock requests.
for (const key of [
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "ZAI_API_KEY",
  "HEMMINGWAY_API_KEY",
  "REPLICATE_API_TOKEN",
  "YOUTUBE_DATA_API_KEY",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
]) {
  process.env[key] = "";
}

// Tests run as a shared install (Google sign-in mode) unless a test turns local mode on.
process.env.TEAL_LOCAL_MODE = "0";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    "postgres://teal:teal@localhost:5432/teal";
}

register("./resolve-loader.ts", import.meta.url);

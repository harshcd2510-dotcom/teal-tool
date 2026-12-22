# Teal Tool

Teal Tool is a YouTube production workspace you run on your own computer. You type one video idea and it builds a plan for the whole video in five steps: **Research → Thumbnail → Script → Edit → Kit** (title, description, chapters and tags). Then you read the script from the built-in **teleprompter** and record takes straight to your computer.

It is for solo YouTube creators and for developers who build tools for creators. Setup takes some comfort with a terminal.

You bring your own AI. Without any AI at all you still get the teleprompter, the research library, a finished sample project and "starter drafts" from templates.

> **No support is guaranteed.** This was a startup project that is no longer being built as a product. The code is shared so people can learn from it, run it and take it further. Issues and pull requests are welcome, but answers may be slow or never come.

![Home](docs/screenshots/home.png)

| Sample project: Script | Teleprompter |
|---|---|
| ![Script](docs/screenshots/sample-script.png) | ![Teleprompter](docs/screenshots/teleprompter.png) |

| Sample project: Thumbnails | Paste your own script |
|---|---|
| ![Thumbnails](docs/screenshots/sample-thumbnails.png) | ![Paste a script](docs/screenshots/paste-script.png) |

## Quick start

You need **Node.js 20 or newer**, **Docker** (for the database) and **Git**.

```bash
git clone https://github.com/harshcd2510-dotcom/teal-tool.git
cd teal-tool

# 1. Start the database (Postgres 16, user/password/database all "teal")
docker compose up -d

# 2. Install and configure
cd web
npm ci
cp .env.example .env.local
```

Open `web/.env.local` and set one line:

```
DATABASE_URL=postgres://teal:teal@localhost:5432/teal
```

```bash
# 3. Create the tables and load the sample project
npm run db:migrate
npm run sample

# 4. Start the app
npm run dev
```

In a **second terminal**, start the background job runner (it builds the five steps of a video):

```bash
cd teal-tool/web
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest --no-discovery
```

Open **http://localhost:3000**. There is no sign-up and no login: on your own computer you are the only user.

No Docker? Any Postgres 16 works. Create a `teal` user and database and point `DATABASE_URL` at it.

## What works without any AI

| Feature | Without AI |
|---|---|
| **Teleprompter** (sidebar → Teleprompter) | Fully works. Paste any script, adjust speed, size and colours, record takes with your camera. Takes download to your computer and are never uploaded. |
| **Sample project** (`npm run sample`, then My Work) | A complete made-up video: research, three title and thumbnail ideas, a full script, an edit plan and the upload kit. Open its Teleprompter too. |
| **Produce a video** (Home) | Works, but each step is a "Starter draft" built from templates. They are a skeleton, not finished writing. |
| **Research library** (Library) | Save YouTube links and notes into collections. Fetching fresh views and uploads needs your own free YouTube API key (below). |
| **Script editing, Identity notes, My Work** | Work. |

## Connect your own AI

Teal Tool never ships with a key. Add **one** of these to `web/.env.local` and restart `npm run dev`. Settings → General → "Your AI" shows what is connected.

- **OpenAI API key:** `OPENAI_API_KEY=...` (default model `gpt-4.1-mini`).
- **OpenRouter:** `OPENROUTER_API_KEY=...` One key for many models. It also turns on web search inside Research.
- **DeepSeek:** `DEEPSEEK_API_KEY=...` The cheapest option for text.
- **Gemini:** `GEMINI_API_KEY=...`
- **Anthropic API key:** `ANTHROPIC_API_KEY=...` (API billing).
- **A local model** with any OpenAI-compatible server, for example [Ollama](https://ollama.com):

  ```
  OPENAI_API_KEY=ollama
  OPENAI_BASE_URL=http://localhost:11434/v1
  ENGINE_MODEL=llama3.1
  OPENAI_INPUT_USD_PER_MILLION=0
  OPENAI_OUTPUT_USD_PER_MILLION=0
  ```

  Small local models often miss the exact JSON shape Teal Tool asks for. When that happens the step falls back to a starter draft.

You pay your AI provider directly. Two guards stop surprises: under `npm run dev` paid calls stop after ₹400 (about $4.50, `TEAL_LLM_BUDGET_INR`), and each person has a monthly usage pool of about $18 (`TEAL_DEFAULT_PLAN`). "Best" mode spends credits from that pool on stronger models.

**Not included:**
- *Sign in with ChatGPT* (using a ChatGPT plan instead of an API key). OpenAI offers this for open-source apps, but it isn't built yet. It is a good contribution (see [CONTRIBUTING](CONTRIBUTING.md)).
- *Claude subscription sign-in.* Anthropic doesn't allow other apps to use Claude.ai logins, so Claude only works with an API key.

## Fresh YouTube data (optional)

The Library can pull public views and uploads for channels you track. Create a free **YouTube Data API v3** key in the [Google Cloud console](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and add `YOUTUBE_DATA_API_KEY=...` to `web/.env.local`. The free quota is 10,000 units a day, which is plenty for one person.

## Advanced and experimental

These need extra setup and were only tested in the original hosted product, not in this open-source version:

- **Insights and Channel Doctor with your private numbers** (CTR, retention). These need Google sign-in (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`), a Google Cloud OAuth app with the YouTube read-only scopes, and `TEAL_YOUTUBE_CONNECT=1`. Setting the Google values turns off local mode, so everyone signs in. Without them, Channel Doctor still chats about YouTube in general and about a channel's public uploads.
- **Thumbnail images.** These need `TEAL_IMAGE_GENERATION=1`, an image model key (`OPENROUTER_API_KEY` or `REPLICATE_API_TOKEN`) and S3-compatible storage (the `R2_*` variables for Cloudflare R2). Without them you get written thumbnail ideas.
- **Face photos on thumbnails** (Identity → Face card). These also need the storage above.

## Known limits

- Built and tested for one person on one computer. It has no hardening for a public, multi-user server.
- Storage for uploaded files (photos, thumbnails, attachments) needs Cloudflare R2 or another S3-compatible service. Local disk storage is not built yet.
- The background job runner comes from the Inngest dev server, which `npx` downloads on first run.
- The Geist font is fetched from Google Fonts when you build. Building offline needs a change in `web/src/app/layout.tsx`.
- B-roll clip generation is turned off.
- Starter drafts without AI are plain on purpose. They show the structure, not the quality.
- The UI and AI prompts are in English. The AI can write in other languages, including mixes like Hinglish.

## Run the checks

From `web/`:

```bash
npm test             # unit and database tests (needs DATABASE_URL)
npx tsc --noEmit     # type check
npm run lint
npm run build
```

## Project layout

```
docker-compose.yml   Postgres for local use
web/                 The Next.js app
  drizzle/           Database migrations (the source of truth for the schema)
  scripts/           db:migrate, db:check, the sample loader, a pipeline eval
  src/app/           Pages and server actions
  src/components/    UI, including film-mode.tsx (the teleprompter)
  src/lib/engines/   The writers for each step (research, thumbnail, script, b-roll, kit)
  src/lib/llm/       Model routing, spend guards and quality checks
  src/inngest/       Background jobs
```

## License

[MIT](LICENSE). The Manrope font in `web/public/fonts` is under the SIL Open Font License (see `OFL.txt` there).

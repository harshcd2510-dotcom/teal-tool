# Contributing to Teal Tool

Thanks for looking. Teal Tool is shared as-is and has no paid maintainer, so the best contributions are small, self-contained and easy to review.

## Before you start

1. Follow the [quick start](README.md#quick-start) and check that the sample project and teleprompter work.
2. Run the checks from `web/`: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
3. For anything bigger than a fix, open an issue first. Describe the creator workflow and, if you can, a before and after.

## Ground rules

- Never put API keys, private scripts, account data or real channel analytics in code, issues, screenshots or test fixtures. Use made-up examples and mocked API calls.
- Schema changes go in a new numbered migration in `web/drizzle/` plus `src/lib/db/schema.ts`, in the same pull request. `npm run db:check` must report no drift (it needs a Postgres role that can create databases; set `MIGCHECK_ADMIN_URL`).
- Every feature should still work, or fail politely, with no AI connected.
- Keep provider names out of creator-facing text.
- Only add provider integrations through official APIs and their published terms. Don't reuse consumer subscription logins unless the provider explicitly allows it for third-party apps.

## Good first ideas

- **Local models.** Make the Ollama path smoother: a model picker in Settings, prompts tuned for small models, clearer errors when the server isn't running.
- **Sign in with ChatGPT.** Let people use their ChatGPT plan instead of an API key, following OpenAI's guide for open-source apps (https://developers.openai.com/siwc/token-sharing-open-source). Check the current terms and the licence of any SDK you use first.
- **Markdown export.** Export a Video's research, script and kit as one `.md` file, and test it with the sample project.
- **More templates.** Better starter drafts for common formats (tutorial, review, story, list), so the no-AI experience is more useful.
- **A better teleprompter.** Mirror mode for beam-splitter rigs, voice-paced scrolling, a remote control from your phone, keeping your place across reloads.
- **More sample projects.** Add a made-up project in another niche or language to `web/scripts/load-sample.ts`.
- **Local file storage.** Store photos and thumbnails on disk instead of Cloudflare R2.
- **Settings page for AI keys.** Today keys live in `web/.env.local`. A local-only settings screen would help people who don't use a terminal.
- **One-command start.** A script or Docker setup that starts Postgres, the app and the job runner together.
- **Continuous integration.** A GitHub Actions workflow that runs the checks above on pull requests.

## Pull requests

- One change per pull request, with a short note on what you tested.
- Add or update tests next to the code you change (`*.test.ts`).
- By contributing you agree your work is released under the [MIT License](LICENSE).

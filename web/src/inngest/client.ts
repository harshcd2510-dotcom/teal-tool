import { Inngest } from "inngest";

/**
 * Background jobs. On your own computer they run on the Inngest dev server (`npx inngest-cli dev`);
 * dev mode is the default unless INNGEST_DEV or an Inngest Cloud signing key says otherwise.
 */
const explicitDev = process.env.INNGEST_DEV?.trim();
export const inngest = new Inngest({
  id: "teal-tool",
  ...(explicitDev ? {} : { isDev: !process.env.INNGEST_SIGNING_KEY?.trim() }),
});

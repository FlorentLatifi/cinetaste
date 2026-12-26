import { readFile } from "node:fs/promises";
import { titlePage } from "./_titlePage.ts";

/** Put next to the function by `includeFiles` in vercel.json, after the build. */
const appPage = new URL("../dist/index.html", import.meta.url);
let html: Promise<string> | undefined;

/** Answers /titles/:id on the live site; vercel.json sends it here as ?id=. */
export default {
  async fetch(request: Request): Promise<Response> {
    html ??= readFile(appPage, "utf8").catch((error: unknown) => {
      // Kept, one failed read would break every link this instance answers.
      html = undefined;
      throw error;
    });
    return titlePage(request.url, {
      html: await html,
      host: process.env.VERCEL_PROJECT_PRODUCTION_URL,
      fetch,
    });
  },
};

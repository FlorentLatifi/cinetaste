import { sitemap } from "./_sitemap.ts";

/** Answers /sitemap.xml on the live site; vercel.json sends it here. */
export default {
  fetch(): Promise<Response> {
    return sitemap({ host: process.env.VERCEL_PROJECT_PRODUCTION_URL, fetch });
  },
};

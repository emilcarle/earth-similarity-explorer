import react from "@vitejs/plugin-react";
import sirv from "sirv";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  // GitHub Pages serves the published page below the repository's name. The build and
  // its preview run in production mode, the dev server in development mode.
  base: mode === "production" ? "/earth-similarity-explorer/" : "/",
  plugins: [
    react(),
    {
      // The dev server serves the pipeline's release folders at /release/<area>/..., the
      // layout a published release keeps. Only in development, so a build never copies them.
      name: "serve-releases",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use(
          "/release",
          sirv("../data/release", { dev: true }),
        );
        // sirv hands a missing file on, so this answers 404 as the release storage would,
        // instead of Vite answering with the page's index.html
        server.middlewares.use("/release", (_request, response) => {
          response.statusCode = 404;
          response.end();
        });
      },
    },
  ],
  server: {
    // The dev server forwards /api/... to the local search API, so the browser
    // sees one address and needs no cross-origin permission (CORS). The API listens on
    // port 8000 when started with uvicorn, and API_PORT=8080 points the dev server at the
    // API's container instead.
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT ?? 8000}`,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
}));

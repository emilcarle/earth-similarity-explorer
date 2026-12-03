import sirv from "sirv";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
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
    // sees one address and needs no cross-origin permission (CORS)
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});

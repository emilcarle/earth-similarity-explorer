import sirv from "sirv";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: mode === "production" ? "/earth-similarity-explorer/" : "/",
  plugins: [
    {
      name: "serve-releases",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use(
          "/release",
          sirv("../data/release", { dev: true }),
        );
        server.middlewares.use("/release", (_request, response) => {
          response.statusCode = 404;
          response.end();
        });
      },
    },
  ],
  server: {
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT ?? 8000}`,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
}));

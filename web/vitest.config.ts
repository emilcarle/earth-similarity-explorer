import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          channel: "chrome",
          args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});

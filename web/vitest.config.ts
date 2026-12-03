import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // The tests run in a real Chrome, since only a browser decodes PNGs and has a GPU
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          // The Chrome installed on the machine, so no browser download is needed
          channel: "chrome",
          // WebGL in software (SwiftShader), the same on a laptop and on a CI runner
          // without a GPU
          args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});

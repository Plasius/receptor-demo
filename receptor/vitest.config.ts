import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@/": `${path.resolve(__dirname, "src")}/`,
      // A valódi "server-only" csomag alapból dob egy hibát (a "react-server"
      // resolve-feltétel nélkül, amit csak Next.js állít be) — teszt alatt az
      // üres, no-op változatát töltjük be helyette.
      "server-only": path.resolve(__dirname, "node_modules/server-only/empty.js"),
    },
  },
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: "file:./prisma/test.db",
      NODE_ENV: "test",
    },
    fileParallelism: false,
  },
});

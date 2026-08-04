import { existsSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";

const TEST_DB = path.resolve(__dirname, "../prisma/test.db");

export default function setup() {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const file = `${TEST_DB}${suffix}`;
    if (existsSync(file)) rmSync(file);
  }

  execSync("npx prisma migrate deploy", {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, DATABASE_URL: "file:./prisma/test.db" },
    stdio: "inherit",
  });
}

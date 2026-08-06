import "server-only";
import pino from "pino";

/**
 * Központi, strukturált naplózó. Fejlesztésben pino-pretty-vel olvasható
 * formátumban ír a konzolra; élesben nyers JSON-t ír stdout-ra, amit a
 * systemd/journald gyűjt be és forgat — nincs külön fájl-kezelés, mert az
 * `next start` alatt egyetlen hosszú életű folyamat írja a naplót, és a
 * journald már megoldja a rotációt/megőrzést.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"),
  transport:
    process.env.NODE_ENV === "production"
      ? undefined
      : { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } },
});

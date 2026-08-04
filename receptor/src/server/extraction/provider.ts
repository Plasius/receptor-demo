import "server-only";
import type { ExtractionProvider } from "./types";
import { MockExtractionProvider } from "./mock-provider";
import { GeminiExtractionProvider } from "./gemini-provider";

export function getExtractionProvider(): ExtractionProvider {
  const providerName = process.env.EXTRACTION_PROVIDER ?? "mock";

  if (providerName === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY nincs beállítva, pedig EXTRACTION_PROVIDER=gemini.");
    }
    const model = process.env.GEMINI_MODEL ?? "gemini-flash-latest";
    return new GeminiExtractionProvider(apiKey, model);
  }

  return new MockExtractionProvider();
}

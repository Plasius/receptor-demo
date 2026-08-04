import "server-only";
import { GoogleGenAI, Type } from "@google/genai";
import type { ExtractionProvider, ExtractionResult } from "./types";

const EXTRACTION_PROMPT = `Elemezd a mellékelt szerződést vagy megrendelést egy magyarországi digitális
out-of-home (DOOH) reklámhálózat számára. A hálózaton belül az ügyfelek "slotokat"
(időszeleteket) bérelnek egy reklám-hurokban, meghatározott időszakra.

Nyerd ki a következő adatokat a dokumentumból, magyar nyelven gondolkodva, de az
eredményt a megadott séma szerint. Minden mezőhöz add meg:
- value: a kinyert érték
- confidence: 0 és 1 közötti szám, mennyire vagy biztos az értékben
- quote: rövid szó szerinti idézet a dokumentumból, ami alapján kinyerted

Ha egy adat nem szerepel a dokumentumban, a value legyen null (vagy szöveges
mezőknél üres string), a confidence 0, a quote "nincs a dokumentumban".

Mezők:
- clientName: az ügyfél (megrendelő) cégneve
- clientTaxId: az ügyfél adószáma
- networkName: a hálózat neve, amire a megrendelés vonatkozik (pl. "Demobox")
- slotsRequested: hány slotot (időszeletet) vesz az ügyfél
- startDate: a kampány kezdő dátuma, ISO formátumban (YYYY-MM-DD)
- endDate: a kampány utolsó napja (inkluzív), ISO formátumban (YYYY-MM-DD)
- mediaName: a leadott/játszandó médiaanyag neve vagy azonosítója
- netAmountMajor: a nettó díj forintban, tizedesjegy nélkül
- vatRate: az ÁFA-kulcs százalékban (pl. 27)
- paymentDueDate: a fizetési határidő, ISO formátumban, vagy null
- invoicingSchedule: "once" (egyszeri), "monthly" (havi), "quarterly" (negyedéves)
  vagy "end_of_campaign" (kampányvégi) — a számlázás ütemezése a dokumentum alapján`;

function extractedFieldSchema(valueType: object) {
  return {
    type: Type.OBJECT,
    properties: {
      value: valueType,
      confidence: { type: Type.NUMBER },
      quote: { type: Type.STRING },
    },
    required: ["value", "confidence", "quote"],
  };
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    clientName: extractedFieldSchema({ type: Type.STRING }),
    clientTaxId: extractedFieldSchema({ type: Type.STRING, nullable: true }),
    networkName: extractedFieldSchema({ type: Type.STRING }),
    slotsRequested: extractedFieldSchema({ type: Type.INTEGER }),
    startDate: extractedFieldSchema({ type: Type.STRING }),
    endDate: extractedFieldSchema({ type: Type.STRING }),
    mediaName: extractedFieldSchema({ type: Type.STRING }),
    netAmountMajor: extractedFieldSchema({ type: Type.NUMBER }),
    vatRate: extractedFieldSchema({ type: Type.NUMBER }),
    paymentDueDate: extractedFieldSchema({ type: Type.STRING, nullable: true }),
    invoicingSchedule: extractedFieldSchema({
      type: Type.STRING,
      enum: ["once", "monthly", "quarterly", "end_of_campaign"],
    }),
  },
  required: [
    "clientName",
    "clientTaxId",
    "networkName",
    "slotsRequested",
    "startDate",
    "endDate",
    "mediaName",
    "netAmountMajor",
    "vatRate",
    "paymentDueDate",
    "invoicingSchedule",
  ],
};

export class GeminiExtractionProvider implements ExtractionProvider {
  readonly name = "gemini";
  private client: GoogleGenAI;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
  }

  async extract(params: { buffer: Buffer; mimeType: string }) {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { data: params.buffer.toString("base64"), mimeType: params.mimeType } },
            { text: EXTRACTION_PROMPT },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    });

    const text = response.text;
    if (!text) {
      throw new Error("A Gemini nem adott vissza szöveges választ.");
    }

    const result = JSON.parse(text) as ExtractionResult;
    const usageMeta = response.usageMetadata;

    return {
      result,
      usage: {
        inputTokens: usageMeta?.promptTokenCount ?? undefined,
        outputTokens: usageMeta?.candidatesTokenCount ?? undefined,
      },
    };
  }
}

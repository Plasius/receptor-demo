import "server-only";
import { GoogleGenAI, Type } from "@google/genai";
import type { CostInvoiceExtractionResult, ExtractionProvider, ExtractionResult } from "./types";

const SALES_CONTRACT_PROMPT = `Elemezd a mellékelt szerződést vagy megrendelést egy magyarországi digitális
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

const COST_INVOICE_PROMPT = `Elemezd a mellékelt BEJÖVŐ költségszámlát vagy nyugtát egy magyarországi
digitális out-of-home (DOOH) reklámhálózatot üzemeltető cég számára (pl.
helyszín-bérleti díj, áramdíj, karbantartás, marketing, üzemeltetési
szolgáltatás számlája). Ez NEM az általunk kiállított, ügyfélnek szóló
számla — ez egy szállítótól/beszállítótól kapott költségbizonylat.

Nyerd ki a következő adatokat a dokumentumból, magyar nyelven gondolkodva, de az
eredményt a megadott séma szerint. Minden mezőhöz add meg:
- value: a kinyert érték
- confidence: 0 és 1 közötti szám, mennyire vagy biztos az értékben
- quote: rövid szó szerinti idézet a dokumentumból, ami alapján kinyerted

Ha egy adat nem szerepel a dokumentumban, a value legyen null (vagy szöveges
mezőknél üres string), a confidence 0, a quote "nincs a dokumentumban".

Mezők:
- vendorName: a számlát kibocsátó szállító/cég neve
- date: a számla kelte vagy teljesítés dátuma, ISO formátumban (YYYY-MM-DD)
- dueDate: a fizetési határidő, ISO formátumban, vagy null
- netAmountMajor: a nettó összeg forintban, tizedesjegy nélkül
- vatRate: az ÁFA-kulcs százalékban (pl. 27)
- description: rövid leírás arról, mire vonatkozik a számla (pl. "2026. augusztusi bérleti díj")
- categoryHint: melyik költségkategóriába illik leginkább — egy szabad szöveges
  javaslat (pl. "Helyszín-bérleti díj", "Áram", "Karbantartás", "Marketing", "Üzemeltetés")
- networkHint: ha a dokumentum utal rá, melyik hálózathoz vagy helyszínhez
  (pl. "Demobox", "Alfa aluljáró") tartozhat a költség; egyébként null`;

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

const SALES_CONTRACT_SCHEMA = {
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

const COST_INVOICE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    vendorName: extractedFieldSchema({ type: Type.STRING }),
    date: extractedFieldSchema({ type: Type.STRING }),
    dueDate: extractedFieldSchema({ type: Type.STRING, nullable: true }),
    netAmountMajor: extractedFieldSchema({ type: Type.NUMBER }),
    vatRate: extractedFieldSchema({ type: Type.NUMBER }),
    description: extractedFieldSchema({ type: Type.STRING }),
    categoryHint: extractedFieldSchema({ type: Type.STRING }),
    networkHint: extractedFieldSchema({ type: Type.STRING, nullable: true }),
  },
  required: ["vendorName", "date", "dueDate", "netAmountMajor", "vatRate", "description", "categoryHint", "networkHint"],
};

export class GeminiExtractionProvider implements ExtractionProvider {
  readonly name = "gemini";
  private client: GoogleGenAI;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
  }

  private async run<T>(params: { buffer: Buffer; mimeType: string }, prompt: string, schema: object) {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { data: params.buffer.toString("base64"), mimeType: params.mimeType } },
            { text: prompt },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    });

    const text = response.text;
    if (!text) {
      throw new Error("A Gemini nem adott vissza szöveges választ.");
    }

    const result = JSON.parse(text) as T;
    const usageMeta = response.usageMetadata;

    return {
      result,
      usage: {
        inputTokens: usageMeta?.promptTokenCount ?? undefined,
        outputTokens: usageMeta?.candidatesTokenCount ?? undefined,
      },
    };
  }

  async extractSalesContract(params: { buffer: Buffer; mimeType: string }) {
    return this.run<ExtractionResult>(params, SALES_CONTRACT_PROMPT, SALES_CONTRACT_SCHEMA);
  }

  async extractCostInvoice(params: { buffer: Buffer; mimeType: string }) {
    return this.run<CostInvoiceExtractionResult>(params, COST_INVOICE_PROMPT, COST_INVOICE_SCHEMA);
  }
}

// Handles authenticated AI writing-assistant requests.
import { Request, Response } from "express";
import OpenAI from "openai";

const openRouter = new OpenAI({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY || "not-configured",
  defaultHeaders: {
    "HTTP-Referer": "https://mossnote.netlify.app",
    "X-OpenRouter-Title": "Mossnote",
  },
});
const PRIMARY_MODEL = "google/gemma-4-31b-it:free";
const FALLBACK_MODEL = "nvidia/nemotron-3.5-lightning:free";
const TITLE_MODELS = [PRIMARY_MODEL, FALLBACK_MODEL];

type ORChatMessage = OpenAI.Chat.Completions.ChatCompletionMessage & {
  reasoning_details?: unknown;
};

type OpenRouterTitleRequest = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
  reasoning: { enabled: boolean };
  max_tokens: number;
};

// Shared helper for AI provider requests.
async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.7
): Promise<string> {
  if (!process.env.OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY is not configured");

  const messages = [
    { role: "system" as const, content: systemPrompt },
    { role: "user" as const, content: userPrompt },
  ];
  const createRequest = (model: string) => ({
    model,
    temperature,
    reasoning: { enabled: true },
    messages,
  } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
    reasoning: { enabled: boolean };
  });

  let response: OpenAI.Chat.Completions.ChatCompletion;
  try {
    response = await openRouter.chat.completions.create(createRequest(PRIMARY_MODEL));
  } catch (error) {
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    if (status !== 429) throw error;

    console.warn(`OpenRouter model ${PRIMARY_MODEL} is rate limited; trying ${FALLBACK_MODEL}.`);
    response = await openRouter.chat.completions.create(createRequest(FALLBACK_MODEL));
  }

  const message = response.choices[0]?.message as ORChatMessage | undefined;
  return typeof message?.content === "string" ? message.content : "";
}

function fallbackTitle(content: string): string {
  return content.trim().split(/\s+/).filter(Boolean).slice(0, 6).join(" ") || "Untitled note";
}

async function callOpenRouterForTitle(content: string): Promise<string> {
  if (!process.env.OPENROUTER_API_KEY) return "";

  console.time("autoTitle AI calls");
  const deadline = AbortSignal.timeout(7500);
  try {
    for (const model of TITLE_MODELS) {
      const baseRequest = {
        model,
        temperature: 0.3,
        max_tokens: 24,
        messages: [
          { role: "user" as const, content: `Give a title of at most 6 words for this note. Reply with only the title, no quotes.\n\n${content.slice(0, 800)}` },
        ],
      };

      try {
        let response: OpenAI.Chat.Completions.ChatCompletion;
        try {
          response = await openRouter.chat.completions.create({
            ...baseRequest,
            reasoning: { enabled: false },
          } as OpenRouterTitleRequest, { timeout: 4000, maxRetries: 0, signal: deadline });
        } catch (error) {
          const status = error instanceof OpenAI.APIError ? error.status : undefined;
          const message = error instanceof Error ? error.message : "";
          if (status !== 400 || !/reasoning|think/i.test(message) || deadline.aborted) throw error;

          response = await openRouter.chat.completions.create({
            ...baseRequest,
          } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, {
            timeout: 4000,
            maxRetries: 0,
            signal: deadline,
          });
        }

        const title = response.choices[0]?.message?.content;
        if (typeof title === "string" && title.trim()) return title;
      } catch {
        console.warn(`Auto-title attempt failed for model ${model}.`);
        if (deadline.aborted) break;
      }
    }
    return "";
  } finally {
    console.timeEnd("autoTitle AI calls");
  }
}

// ── Error response helper ────────────────────────────────────────────────────
function handleAiError(res: Response, error: unknown): void {
  console.error("AI controller error:", error);
  const isConfig = (error as Error).message === "OPENROUTER_API_KEY is not configured";
  res.status(isConfig ? 500 : 502).json({
    message: isConfig ? "AI service is not configured" : "AI service is unavailable",
  });
}

// ── POST /api/ai/summarize ───────────────────────────────────────────────────
export async function summarizeNote(req: Request, res: Response): Promise<void> {
  try {
    const { content } = req.body as { content: string };

    if (!content?.trim()) {
      res.status(400).json({ message: "Note content is required" });
      return;
    }

    const summary = await callOpenRouter(
      "You are a concise note summarizer.",
      `Extract the single most important idea from this note and explain it in 2-3 sentences. Be direct and specific. No filler phrases like "this note discusses".\n\nNote:\n${content.slice(0, 2000)}`,
      0.7
    );

    res.status(200).json({ summary: summary.trim() || "No summary generated." });
  } catch (error) {
    handleAiError(res, error);
  }
}

// ── POST /api/ai/improve ────────────────────────────────────────────────────
export async function improveWriting(req: Request, res: Response): Promise<void> {
  try {
    const { content } = req.body as { content: string };

    if (!content?.trim()) {
      res.status(400).json({ message: "Note content is required" });
      return;
    }

    const improved = await callOpenRouter(
      "You are a professional writing assistant.",
      `Rewrite this note for maximum clarity. Remove redundancy, fix structure, keep all original information. Use markdown. Do not add new ideas.\n\nNote:\n${content}`,
      0.7
    );

    res.status(200).json({ improved: improved.trim() || "Could not improve the note." });
  } catch (error) {
    handleAiError(res, error);
  }
}

// ── POST /api/ai/auto-title ─────────────────────────────────────────────────
export async function autoTitle(req: Request, res: Response): Promise<void> {
  console.time("autoTitle handler");
  try {
    const { content = "" } = (req.body ?? {}) as { content?: string };
    const noteContent = typeof content === "string" ? content : "";
    const raw = await callOpenRouterForTitle(noteContent);
    const generatedTitle = raw.replace(/^["'`]+|["'`]+$/g, "").replace(/\n.*/s, "").trim();
    res.status(200).json({ title: generatedTitle || fallbackTitle(noteContent) });
  } finally {
    console.timeEnd("autoTitle handler");
  }
}

// ── POST /api/ai/custom ─────────────────────────────────────────────────────
export async function customPrompt(req: Request, res: Response): Promise<void> {
  try {
    const { content, userPrompt } = req.body as { content: string; userPrompt: string };

    if (!userPrompt?.trim()) {
      res.status(400).json({ message: "A prompt is required" });
      return;
    }

    const result = await callOpenRouter(
      "You are a helpful AI assistant for a note-taking app. Respond concisely and directly.",
      `${userPrompt}\n\nNote:\n${(content ?? "").slice(0, 2000)}`,
      0.7
    );

    res.status(200).json({ result: result.trim() || "No response generated." });
  } catch (error) {
    handleAiError(res, error);
  }
}

// ── POST /api/ai/rephrase ───────────────────────────────────────────────────
export async function rephraseNote(req: Request, res: Response): Promise<void> {
  try {
    const { content } = req.body as { content: string };

    if (!content?.trim()) {
      res.status(400).json({ message: "Note content is required" });
      return;
    }

    const rephrased = await callOpenRouter(
      "You are a professional writing assistant.",
      `Rephrase this note in a completely different way while preserving the exact meaning. Change the sentence structure and word choices throughout. Use markdown. Output only the rephrased note, no explanation.\n\nNote:\n${content}`,
      0.7
    );

    res.status(200).json({ rephrased: rephrased.trim() || "Could not rephrase the note." });
  } catch (error) {
    handleAiError(res, error);
  }
}

import { Router } from "express";
import { randomUUID } from "crypto";
import { GoogleGenAI } from "@google/genai";
import {
  AnalyzeScreenBody,
  AskWraithBody,
} from "@workspace/api-zod";

const router = Router();

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY must be set.");
}

const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

interface Snapshot {
  id: string;
  timestamp: number;
  description: string;
  activity: string;
  raw_text: string | null;
  confusion_signals: string | null;
}

interface IndexEntry {
  id: string;
  text: string;
  timestamp: number;
  activity: string;
}

const snapshots: Snapshot[] = [];
const index: IndexEntry[] = [];

function addSnapshot(s: Snapshot) {
  snapshots.push(s);
  if (snapshots.length > 40) snapshots.shift();
}

function addToIndex(entry: IndexEntry) {
  index.push(entry);
  if (index.length > 40) index.shift();
}

function searchContext(query: string, topK = 6): IndexEntry[] {
  if (index.length === 0) return [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = index.map((entry) => {
    const text = entry.text.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (text.includes(word)) score += 1;
    }
    return { entry, score };
  });
  scored.sort((a, b) => b.score - a.score || b.entry.timestamp - a.entry.timestamp);
  const top = scored.slice(0, topK);
  return top.every((s) => s.score === 0) ? index.slice(-topK) : top.map((s) => s.entry);
}

router.post("/wraith/analyze", async (req, res) => {
  const parsed = AnalyzeScreenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { image, mimeType = "image/jpeg" } = parsed.data;

  try {
    const response = await genai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: mimeType as "image/jpeg" | "image/png",
                data: image,
              },
            },
            {
              text: `Analyze this screenshot of a student's whiteboard or learning workspace. The student may be solving a math problem, writing notes, drawing diagrams, working through a science concept, or brainstorming ideas. Return JSON only:
{
  "description": "1-2 sentence summary of what the student is working on and what's visible",
  "activity": "one of: problem_solving|writing|drawing|stuck|reviewing|idle|other",
  "visible_text": "any important equations, text, diagrams or formulas visible (max 200 chars)",
  "confusion_signals": "signs of confusion: erasing, incomplete work, repeated attempts, crossed-out text — or null if none"
}
Only return the JSON, nothing else.`,
            },
          ],
        },
      ],
    });

    const raw = response.text ?? "";
    let analysis = {
      description: "Student is working on the whiteboard",
      activity: "other",
      visible_text: "",
      confusion_signals: null as string | null,
    };

    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        analysis = {
          description: parsed.description ?? analysis.description,
          activity: parsed.activity ?? analysis.activity,
          visible_text: parsed.visible_text ?? "",
          confusion_signals: parsed.confusion_signals ?? null,
        };
      }
    } catch {
      // fallback to defaults
    }

    const snapshot: Snapshot = {
      id: randomUUID(),
      timestamp: Date.now(),
      description: analysis.description,
      activity: analysis.activity,
      raw_text: analysis.visible_text || null,
      confusion_signals: analysis.confusion_signals,
    };

    addSnapshot(snapshot);
    addToIndex({
      id: snapshot.id,
      text: `${analysis.description} | Visible: ${analysis.visible_text} | Confusion: ${analysis.confusion_signals ?? "none"}`,
      timestamp: snapshot.timestamp,
      activity: analysis.activity,
    });

    res.json({ ok: true, snapshot });
  } catch (err) {
    req.log.error({ err }, "Failed to analyze whiteboard");
    res.status(500).json({ error: "Analysis failed" });
  }
});

router.post("/wraith/ask", async (req, res) => {
  const parsed = AskWraithBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { question } = parsed.data;

  const relevant = searchContext(question, 6);
  const contextSnippets = relevant.map(
    (e) => `[${new Date(e.timestamp).toLocaleTimeString()}] ${e.text}`
  );

  if (contextSnippets.length === 0) {
    res.json({
      answer:
        "I haven't observed any whiteboard activity yet. Start working on the board and I'll build up context about your session.",
      context_used: [],
    });
    return;
  }

  const contextBlock = contextSnippets
    .map((s, i) => `[Observation ${i + 1}]: ${s}`)
    .join("\n\n");

  try {
    const response = await genai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `You are WRAITH, an ambient AI tutor that has been silently watching a student's whiteboard session.
You have observed the following over the past session:

${contextBlock}

The student just asked (without needing to explain their work, because you already watched):
"${question}"

Answer as a patient, encouraging tutor who has been watching their work the whole time. Reference what you specifically observed — what they wrote, what they erased, where they seemed stuck. Be specific, helpful, and concise. Maximum 3 paragraphs. Never say "based on what you told me" — you observed it yourself.`,
            },
          ],
        },
      ],
    });

    const answer = response.text ?? "Unable to generate a response.";
    res.json({ answer, context_used: contextSnippets });
  } catch (err) {
    req.log.error({ err }, "Failed to generate tutor answer");
    res.status(500).json({ error: "Answer generation failed" });
  }
});

router.get("/wraith/context", (_req, res) => {
  res.json({ snapshots: snapshots.slice(-10) });
});

export default router;

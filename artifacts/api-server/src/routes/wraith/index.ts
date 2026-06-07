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
  const q = query.toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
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
  if (top.every((s) => s.score === 0)) {
    return index.slice(-topK);
  }
  return top.map((s) => s.entry);
}

router.post("/wraith/analyze", async (req, res) => {
  const parsed = AnalyzeScreenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { image } = parsed.data;

  try {
    const response = await genai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: image,
              },
            },
            {
              text: `Analyze this screenshot of a developer's screen. Return JSON only:
{
  "description": "1-2 sentence summary of what they're doing and what's visible",
  "activity": "one of: coding|debugging|browsing|reading|terminal|other",
  "visible_text": "any important code, error messages, or text visible (max 200 chars)"
}
Only return the JSON, nothing else.`,
            },
          ],
        },
      ],
    });

    const raw = response.text ?? "";
    let analysis = {
      description: "Screen activity",
      activity: "other",
      visible_text: "",
    };

    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        analysis = JSON.parse(jsonMatch[0]);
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
    };

    addSnapshot(snapshot);
    addToIndex({
      id: snapshot.id,
      text: `${analysis.description} | Visible: ${analysis.visible_text}`,
      timestamp: snapshot.timestamp,
      activity: analysis.activity,
    });

    res.json({ ok: true, snapshot });
  } catch (err) {
    req.log.error({ err }, "Failed to analyze screenshot");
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
        "I haven't observed anything yet. Activate WRAITH and let me watch your screen for a moment first.",
      context_used: [],
    });
    return;
  }

  const contextBlock = contextSnippets
    .map((s, i) => `[Context ${i + 1}]: ${s}`)
    .join("\n\n");

  try {
    const response = await genai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `You are WRAITH, an ambient AI that has been silently watching a developer's screen.
You have observed the following over the past session:

${contextBlock}

The developer just asked (WITHOUT providing any additional context, because you already know):
"${question}"

Answer as if you were a senior engineer who has been sitting next to them and watching everything.
Be specific — reference what you actually saw. Be concise but complete. Maximum 3 paragraphs.`,
            },
          ],
        },
      ],
    });

    const answer = response.text ?? "Unable to generate a response.";
    res.json({ answer, context_used: contextSnippets });
  } catch (err) {
    req.log.error({ err }, "Failed to generate answer");
    res.status(500).json({ error: "Answer generation failed" });
  }
});

router.get("/wraith/context", (_req, res) => {
  res.json({ snapshots: snapshots.slice(-10) });
});

export default router;

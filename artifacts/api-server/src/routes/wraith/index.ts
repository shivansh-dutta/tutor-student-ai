import { Router } from "express";
import { randomUUID } from "crypto";
import { GoogleGenAI } from "@google/genai";
import {
  AnalyzeScreenBody,
  AskWraithBody,
  CreateSessionBody,
} from "@workspace/api-zod";

const router = Router();

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY must be set.");
}

const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// ── Types ─────────────────────────────────────────────────────────────────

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

interface StudentStore {
  name: string;
  snapshots: Snapshot[];
  index: IndexEntry[];
  lastActive: number;
  resolved: boolean;
}

interface Session {
  question: string;
  students: Map<string, StudentStore>;
}

// ── In-memory stores ──────────────────────────────────────────────────────

// Legacy single-student store (kept for backward-compat with the old /wraith/context endpoint)
const legacySnapshots: Snapshot[] = [];
const legacyIndex: IndexEntry[] = [];

// Session store: sessionId → Session
const sessions = new Map<string, Session>();

// ── Helpers ───────────────────────────────────────────────────────────────

function generateSessionId(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let id = "";
  for (let i = 0; i < 6; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

function addToStore(
  snapshotsArr: Snapshot[],
  indexArr: IndexEntry[],
  snapshot: Snapshot,
  analysis: { description: string; visible_text: string; confusion_signals: string | null }
) {
  snapshotsArr.push(snapshot);
  if (snapshotsArr.length > 40) snapshotsArr.shift();
  indexArr.push({
    id: snapshot.id,
    text: `${analysis.description} | Visible: ${analysis.visible_text} | Confusion: ${analysis.confusion_signals ?? "none"}`,
    timestamp: snapshot.timestamp,
    activity: snapshot.activity,
  });
  if (indexArr.length > 40) indexArr.shift();
}

function searchContext(indexArr: IndexEntry[], query: string, topK = 6): IndexEntry[] {
  if (indexArr.length === 0) return [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = indexArr.map((entry) => {
    const text = entry.text.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (text.includes(word)) score += 1;
    }
    return { entry, score };
  });
  scored.sort((a, b) => b.score - a.score || b.entry.timestamp - a.entry.timestamp);
  const top = scored.slice(0, topK);
  return top.every((s) => s.score === 0) ? indexArr.slice(-topK) : top.map((s) => s.entry);
}

function isStudentStuck(student: StudentStore): boolean {
  if (student.resolved) return false;
  const recent = student.snapshots.slice(-2);
  return recent.length === 2 && recent.every((s) => s.activity === "stuck");
}

// ── Routes ────────────────────────────────────────────────────────────────

// Create a new session
router.post("/wraith/session", (req, res) => {
  const parsed = CreateSessionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { question } = parsed.data;
  let sessionId = generateSessionId();
  // Avoid collisions (extremely unlikely but safe)
  while (sessions.has(sessionId)) {
    sessionId = generateSessionId();
  }
  sessions.set(sessionId, { question, students: new Map() });
  res.json({ sessionId, question });
});

// Get all students in a session
router.get("/wraith/session/:sessionId/students", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  const students = Array.from(session.students.entries()).map(([studentId, s]) => {
    const lastSnap = s.snapshots[s.snapshots.length - 1] ?? null;
    const confusionCount = s.snapshots.filter((sn) => sn.confusion_signals).length;
    return {
      studentId,
      name: s.name,
      activity: lastSnap?.activity ?? "idle",
      lastObservation: lastSnap?.description ?? null,
      confusionSignals: lastSnap?.confusion_signals ?? null,
      confusionCount,
      isStuck: isStudentStuck(s),
      resolved: s.resolved,
      lastActive: s.lastActive,
      observationCount: s.snapshots.length,
    };
  });

  res.json({ sessionId: req.params.sessionId, question: session.question, students });
});

// Get all snapshots for a specific student
router.get("/wraith/session/:sessionId/students/:studentId", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const student = session.students.get(req.params.studentId);
  if (!student) {
    res.status(404).json({ error: "Student not found" });
    return;
  }
  res.json({
    studentId: req.params.studentId,
    name: student.name,
    snapshots: student.snapshots,
  });
});

// Resolve (clear stuck flag) for a student
router.post("/wraith/session/:sessionId/students/:studentId/resolve", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const student = session.students.get(req.params.studentId);
  if (!student) {
    res.status(404).json({ error: "Student not found" });
    return;
  }
  student.resolved = true;
  res.json({ ok: true });
});

// Analyze a screenshot
router.post("/wraith/analyze", async (req, res) => {
  const parsed = AnalyzeScreenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { image, mimeType = "image/jpeg", sessionId, studentId, studentName } = parsed.data;

  // Resolve session / student context
  let session: Session | undefined;
  let studentStore: StudentStore | undefined;
  let sessionQuestion: string | null = null;

  if (sessionId && studentId) {
    session = sessions.get(sessionId);
    if (session) {
      sessionQuestion = session.question;
      if (!session.students.has(studentId)) {
        session.students.set(studentId, {
          name: studentName ?? studentId,
          snapshots: [],
          index: [],
          lastActive: Date.now(),
          resolved: false,
        });
      }
      studentStore = session.students.get(studentId)!;
    }
  }

  try {
    const questionContext = sessionQuestion
      ? `\nThe session question the student is working on: "${sessionQuestion}"\n`
      : "";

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
              text: `Analyze this screenshot of a student's whiteboard or learning workspace. The student may be solving a math problem, writing notes, drawing diagrams, working through a science concept, or brainstorming ideas.${questionContext}
Return JSON only:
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

    if (studentStore) {
      // New per-student session mode
      addToStore(studentStore.snapshots, studentStore.index, snapshot, analysis);
      studentStore.lastActive = Date.now();
      // Every new observation resets the resolved flag so a fresh stuck sequence re-raises the alert
      studentStore.resolved = false;
    } else {
      // Legacy single-student mode
      addToStore(legacySnapshots, legacyIndex, snapshot, analysis);
    }

    res.json({ ok: true, snapshot });
  } catch (err) {
    req.log.error({ err }, "Failed to analyze whiteboard");
    res.status(500).json({ error: "Analysis failed" });
  }
});

// Ask WRAITH a question
router.post("/wraith/ask", async (req, res) => {
  const parsed = AskWraithBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }

  const { question, sessionId, studentId } = parsed.data;

  // Choose which index to search
  let searchIndex: IndexEntry[] = legacyIndex;
  let contextLabel = "a student's whiteboard session";

  if (sessionId) {
    const session = sessions.get(sessionId);
    if (session) {
      if (studentId) {
        const student = session.students.get(studentId);
        searchIndex = student?.index ?? [];
        contextLabel = `${student?.name ?? studentId}'s whiteboard session`;
      } else {
        // Aggregate all students
        const allEntries: IndexEntry[] = [];
        for (const [sid, s] of session.students) {
          for (const e of s.index) {
            allEntries.push({ ...e, text: `[${s.name}] ${e.text}` });
          }
        }
        searchIndex = allEntries;
        contextLabel = `a classroom session on: "${session.question}"`;
      }
    }
  }

  const relevant = searchContext(searchIndex, question, 6);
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
              text: `You are WRAITH, an ambient AI tutor that has been silently watching ${contextLabel}.
You have observed the following over the past session:

${contextBlock}

The question asked (without context needed, because you already watched):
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

// Legacy context endpoint (single-student mode)
router.get("/wraith/context", (_req, res) => {
  res.json({ snapshots: legacySnapshots.slice(-10) });
});

export default router;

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

// Seed demo data for hackathon pitches
router.post("/wraith/session/:sessionId/seed-demo", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  const now = Date.now();
  const min = 60_000;

  const demoStudents: Array<{
    id: string;
    name: string;
    snapshots: Snapshot[];
    resolved: boolean;
  }> = [
    {
      id: "demo-alice",
      name: "Alice",
      resolved: false,
      snapshots: [
        {
          id: randomUUID(),
          timestamp: now - 12 * min,
          description: "Alice wrote the equation 2x + 5 = 13 at the top of her board and underlined it twice.",
          activity: "writing",
          raw_text: "2x + 5 = 13",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 9 * min,
          description: "Alice is subtracting 5 from both sides: 2x = 8, and has circled the step.",
          activity: "problem_solving",
          raw_text: "2x + 5 = 13 → 2x = 8",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 6 * min,
          description: "Alice has divided both sides by 2 and written x = 4 in large text with a box around it.",
          activity: "problem_solving",
          raw_text: "2x = 8 → x = 4 ✓",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 3 * min,
          description: "Alice is checking her work by substituting x = 4 back into the original equation.",
          activity: "reviewing",
          raw_text: "Check: 2(4) + 5 = 13 ✓",
          confusion_signals: null,
        },
      ],
    },
    {
      id: "demo-bob",
      name: "Bob",
      resolved: false,
      snapshots: [
        {
          id: randomUUID(),
          timestamp: now - 14 * min,
          description: "Bob copied the equation 2x + 5 = 13 but then crossed it out and rewrote it.",
          activity: "writing",
          raw_text: "2x + 5 = 13",
          confusion_signals: "Crossed out initial attempt; appears to have started over.",
        },
        {
          id: randomUUID(),
          timestamp: now - 11 * min,
          description: "Bob subtracted 5 incorrectly, writing 2x = 18 instead of 2x = 8.",
          activity: "problem_solving",
          raw_text: "2x + 5 = 13 → 2x = 18 (?)",
          confusion_signals: "Arithmetic error: added instead of subtracted. Multiple question marks visible.",
        },
        {
          id: randomUUID(),
          timestamp: now - 8 * min,
          description: "Bob erased his last line and appears to be staring at the board without writing.",
          activity: "stuck",
          raw_text: "2x + 5 = 13 → ???",
          confusion_signals: "Erased previous work; no new progress. Student may be confused about inverse operations.",
        },
        {
          id: randomUUID(),
          timestamp: now - 5 * min,
          description: "Bob has tried two more incorrect approaches and circled the equation with a large question mark.",
          activity: "stuck",
          raw_text: "2x + 5 = 13  ?????",
          confusion_signals: "Multiple failed attempts visible. Student is clearly stuck — needs teacher intervention.",
        },
      ],
    },
    {
      id: "demo-carlos",
      name: "Carlos",
      resolved: false,
      snapshots: [
        {
          id: randomUUID(),
          timestamp: now - 13 * min,
          description: "Carlos has drawn a balance scale diagram to represent the equation visually.",
          activity: "drawing",
          raw_text: "2x + 5 = 13  [balance scale diagram]",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 10 * min,
          description: "Carlos annotated his diagram showing 5 being removed from each side of the scale.",
          activity: "drawing",
          raw_text: "−5 from each side → 2x = 8",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 7 * min,
          description: "Carlos wrote a clear step-by-step solution alongside the diagram: 2x+5=13, 2x=8, x=4.",
          activity: "problem_solving",
          raw_text: "Step 1: 2x=8  Step 2: x=4",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 4 * min,
          description: "Carlos is adding notes explaining why each step works, writing 'balance must stay equal'.",
          activity: "writing",
          raw_text: "balance must stay equal → do same to both sides",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 1 * min,
          description: "Carlos finished and is now writing a second example problem to practice further.",
          activity: "problem_solving",
          raw_text: "Extra: 3x − 2 = 10 → x = 4",
          confusion_signals: null,
        },
      ],
    },
    {
      id: "demo-diana",
      name: "Diana",
      resolved: false,
      snapshots: [
        {
          id: randomUUID(),
          timestamp: now - 11 * min,
          description: "Diana started by writing the equation and listing the steps she plans to follow.",
          activity: "writing",
          raw_text: "2x + 5 = 13  Plan: 1) -5  2) ÷2",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 8 * min,
          description: "Diana correctly subtracted 5 from both sides and wrote 2x = 8.",
          activity: "problem_solving",
          raw_text: "2x + 5 − 5 = 13 − 5 → 2x = 8",
          confusion_signals: null,
        },
        {
          id: randomUUID(),
          timestamp: now - 6 * min,
          description: "Diana paused and reread her work, erasing a small notation before continuing.",
          activity: "reviewing",
          raw_text: "2x = 8",
          confusion_signals: "Minor erasure — appeared to reconsider notation but did not make an error.",
        },
        {
          id: randomUUID(),
          timestamp: now - 3 * min,
          description: "Diana divided both sides by 2 and wrote x = 4, then added a checkmark.",
          activity: "problem_solving",
          raw_text: "x = 4 ✓",
          confusion_signals: null,
        },
      ],
    },
  ];

  for (const demo of demoStudents) {
    const store: StudentStore = {
      name: demo.name,
      snapshots: demo.snapshots,
      index: demo.snapshots.map((sn) => ({
        id: sn.id,
        text: `${sn.description} | Visible: ${sn.raw_text ?? ""} | Confusion: ${sn.confusion_signals ?? "none"}`,
        timestamp: sn.timestamp,
        activity: sn.activity,
      })),
      lastActive: demo.snapshots[demo.snapshots.length - 1]?.timestamp ?? now,
      resolved: demo.resolved,
    };
    session.students.set(demo.id, store);
  }

  res.json({ ok: true, studentCount: demoStudents.length });
});

// Legacy context endpoint (single-student mode)
router.get("/wraith/context", (_req, res) => {
  res.json({ snapshots: legacySnapshots.slice(-10) });
});

export default router;

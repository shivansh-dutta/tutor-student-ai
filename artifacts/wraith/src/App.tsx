import { useState, useEffect, useCallback, useRef, useMemo, memo } from "react";
import { Switch, Route, Router as WouterRouter, Link, useParams, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQuery, useMutation } from "@tanstack/react-query";
import { Tldraw, useEditor } from "tldraw";
import "tldraw/tldraw.css";
import { Toaster } from "@/components/ui/toaster";
import {
  useAnalyzeScreen,
  useAskWraith,
  useCreateSession,
  useGetSessionStudents,
  useGetStudentSnapshots,
  useResolveStudent,
  useSeedDemoSession,
  getGetSessionStudentsQueryKey,
  getGetStudentSnapshotsQueryKey,
} from "@workspace/api-client-react";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts";
import {
  BookOpen,
  Brain,
  Send,
  Loader2,
  Users,
  AlertTriangle,
  Clock,
  Sparkles,
  Eye,
  Bell,
  CheckCircle2,
  ChevronDown,
  Plus,
  FlaskConical,
} from "lucide-react";

const queryClient = new QueryClient();

// ── Constants ─────────────────────────────────────────────────────────────

type Message = {
  id: string;
  role: "user" | "wraith";
  text: string;
  context_used?: string[];
  pending?: boolean;
};

const ACTIVITY_LABELS: Record<string, string> = {
  problem_solving: "Problem Solving",
  writing: "Writing",
  drawing: "Drawing",
  stuck: "Stuck",
  reviewing: "Reviewing",
  idle: "Idle",
  other: "Working",
};

const ACTIVITY_COLORS: Record<string, string> = {
  problem_solving: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
  writing: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  drawing: "bg-violet-500/20 text-violet-300 border-violet-500/30",
  stuck: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  reviewing: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  idle: "bg-slate-500/20 text-slate-400 border-slate-500/30",
  other: "bg-slate-500/20 text-slate-400 border-slate-500/30",
};

const CHART_ACTIVITY_COLORS: Record<string, string> = {
  problem_solving: "#6366f1",
  writing: "#3b82f6",
  drawing: "#8b5cf6",
  stuck: "#f59e0b",
  reviewing: "#10b981",
  idle: "#475569",
  other: "#475569",
};

// ── Canvas capture component ──────────────────────────────────────────────

function CanvasWatcher({
  onCapture,
  onScanningChange,
}: {
  onCapture: (base64: string) => void;
  onScanningChange: (scanning: boolean) => void;
}) {
  const editor = useEditor();
  const onCaptureRef = useRef(onCapture);
  const onScanningChangeRef = useRef(onScanningChange);
  useEffect(() => { onCaptureRef.current = onCapture; }, [onCapture]);
  useEffect(() => { onScanningChangeRef.current = onScanningChange; }, [onScanningChange]);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const PAUSE_MS = 5000;

    const capture = async () => {
      const shapes = editor.getCurrentPageShapes();
      if (shapes.length === 0) {
        onScanningChangeRef.current(false);
        return;
      }
      try {
        const { blob } = await editor.toImage(shapes, { format: "jpeg", quality: 0.7 });
        const arrayBuffer = await blob.arrayBuffer();
        const uint8 = new Uint8Array(arrayBuffer);
        let binary = "";
        for (let i = 0; i < uint8.byteLength; i++) binary += String.fromCharCode(uint8[i]);
        onCaptureRef.current(btoa(binary));
      } catch {
        // silent
      } finally {
        onScanningChangeRef.current(false);
      }
    };

    const scheduleCapture = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      onScanningChangeRef.current(true);
      debounceTimer = setTimeout(capture, PAUSE_MS);
    };

    const unsub = editor.store.listen(scheduleCapture, { scope: "document" });
    return () => {
      unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [editor]);

  return null;
}

// ── Chat hook ─────────────────────────────────────────────────────────────

function useChat(sessionId?: string, studentId?: string) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const askWraith = useAskWraith();

  const submit = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      const question = input.trim();
      if (!question || askWraith.isPending) return;
      setInput("");
      const uid = Date.now().toString();
      const pid = (Date.now() + 1).toString();
      setMessages((prev) => [
        ...prev,
        { id: uid, role: "user", text: question },
        { id: pid, role: "wraith", text: "Thinking...", pending: true },
      ]);
      askWraith.mutate(
        { data: { question, sessionId, studentId } },
        {
          onSuccess: (data) =>
            setMessages((prev) =>
              prev.map((m) =>
                m.id === pid
                  ? { ...m, text: data.answer, context_used: data.context_used, pending: false }
                  : m
              )
            ),
          onError: () =>
            setMessages((prev) =>
              prev.map((m) =>
                m.id === pid
                  ? { ...m, text: "Could not reach WRAITH. Try again.", pending: false }
                  : m
              )
            ),
        }
      );
    },
    [input, askWraith, sessionId, studentId]
  );

  return { messages, input, setInput, submit, isPending: askWraith.isPending };
}

// ── Teacher Landing — create a session ────────────────────────────────────

function TeacherLanding() {
  const [question, setQuestion] = useState("");
  const [, navigate] = useLocation();
  const createSession = useCreateSession();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || createSession.isPending) return;
    createSession.mutate(
      { data: { question: question.trim() } },
      {
        onSuccess: (data) => {
          navigate(`/teacher/${data.sessionId}`);
        },
      }
    );
  };

  return (
    <div className="flex flex-col items-center justify-center h-screen bg-background text-foreground gap-10 px-6">
      <div className="flex flex-col items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 flex items-center justify-center">
          <Brain className="w-6 h-6 text-primary" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">WRAITH Classroom</h1>
        <p className="text-sm text-muted-foreground text-center max-w-sm">
          Start a session. Students join with your code and WRAITH watches every board in real time.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground uppercase tracking-widest">
            Session Question
          </label>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Solve: 2x + 5 = 13"
            rows={3}
            className="w-full bg-card border border-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-primary/60 transition-colors resize-none"
            data-testid="input-session-question"
          />
        </div>
        <button
          type="submit"
          disabled={!question.trim() || createSession.isPending}
          className="w-full py-3 bg-primary/90 hover:bg-primary text-white rounded-xl font-medium text-sm disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
          data-testid="button-start-session"
        >
          {createSession.isPending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Plus className="w-4 h-4" />
          )}
          Start Session
        </button>
        {createSession.isError && (
          <p className="text-xs text-red-400 text-center">Failed to create session. Try again.</p>
        )}
      </form>
    </div>
  );
}

// ── Student Canvas (memo-isolated so tldraw never sees parent re-renders) ──

const StudentCanvas = memo(function StudentCanvas({
  persistenceKey,
  onCapture,
  onScanningChange,
  scannerLineRef,
  hintRef,
}: {
  persistenceKey: string;
  onCapture: (b64: string) => void;
  onScanningChange: (scanning: boolean) => void;
  scannerLineRef: React.RefObject<HTMLDivElement | null>;
  hintRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="flex-1 relative">
      <div className="absolute inset-0">
        <Tldraw persistenceKey={persistenceKey}>
          <CanvasWatcher onCapture={onCapture} onScanningChange={onScanningChange} />
        </Tldraw>
      </div>
      <div ref={hintRef} className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none z-10">
        <div className="flex items-center gap-2 bg-card/90 backdrop-blur border border-primary/30 rounded-full px-4 py-2 text-xs text-muted-foreground shadow-lg">
          <Eye className="w-3 h-3 text-primary animate-pulse" />
          Start drawing — WRAITH will begin observing
        </div>
      </div>
      <div ref={scannerLineRef} className="scanner-line" style={{ opacity: 0 }} />
    </div>
  );
});

// ── Student Join View ─────────────────────────────────────────────────────

function StudentJoinView() {
  const search = new URLSearchParams(window.location.search);
  const sessionId = search.get("session") ?? "";

  const storageKey = `wraith-student-${sessionId}`;
  const stored = (() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? "null"); } catch { return null; }
  })();

  const [name, setNameState] = useState<string>(stored?.name ?? "");
  const [studentId] = useState<string>(stored?.studentId ?? randomId());
  const [joined, setJoined] = useState<boolean>(!!stored?.name);
  const [nameInput, setNameInput] = useState("");

  const [captureCount, setCaptureCount] = useState(0);
  const analyzeScreen = useAnalyzeScreen();
  const chat = useChat(sessionId || undefined, studentId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const obsBottomRef = useRef<HTMLDivElement>(null);

  // Keep a ref to the latest analyzeScreen so handleCapture can be zero-dep.
  const analyzeScreenRef = useRef(analyzeScreen);
  useEffect(() => { analyzeScreenRef.current = analyzeScreen; }, [analyzeScreen]);

  // Keep refs to the latest sessionId/studentId/name so handleCapture is zero-dep.
  const sessionIdRef = useRef(sessionId);
  const studentIdRef = useRef(studentId);
  const nameRef = useRef(name);
  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);
  useEffect(() => { studentIdRef.current = studentId; }, [studentId]);
  useEffect(() => { nameRef.current = name; }, [name]);

  // All visual-state refs — DOM-only updates, no React re-renders near tldraw.
  const scannerLineRef = useRef<HTMLDivElement>(null);
  const analyzeIndicatorRef = useRef<HTMLSpanElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const handleScanningChange = useCallback((scanning: boolean) => {
    if (scannerLineRef.current) scannerLineRef.current.style.opacity = scanning ? "1" : "0";
    if (analyzeIndicatorRef.current) analyzeIndicatorRef.current.style.display = scanning ? "flex" : "none";
  }, []);

  // Fetch session question for display
  const { data: sessionData } = useGetSessionStudents(sessionId, {
    query: {
      enabled: !!sessionId,
      refetchInterval: 5000,
      queryKey: getGetSessionStudentsQueryKey(sessionId),
    },
  });

  // Fetch this student's full observation history
  const { data: snapshotsData } = useGetStudentSnapshots(sessionId, studentId, {
    query: {
      enabled: !!sessionId && joined,
      refetchInterval: 5000,
      retry: false,
      queryKey: getGetStudentSnapshotsQueryKey(sessionId, studentId),
    },
  });

  const observations = snapshotsData?.snapshots ?? [];
  const sessionQuestion = sessionData?.question ?? "";
  const isActive = captureCount > 0;

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const n = nameInput.trim();
    if (!n) return;
    setNameState(n);
    setJoined(true);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ name: n, studentId }));
    } catch { /**/ }
  };

  const handleCapture = useCallback(
    (base64: string) => {
      const sid = sessionIdRef.current;
      const uid = studentIdRef.current;
      analyzeScreenRef.current.mutate(
        {
          data: {
            image: base64,
            mimeType: "image/jpeg",
            sessionId: sid || undefined,
            studentId: uid,
            studentName: nameRef.current,
          },
        },
        {
          onSuccess: () => {
            setCaptureCount((n) => n + 1);
            // Hide the "start drawing" hint via ref — no React re-render needed
            if (hintRef.current) hintRef.current.style.display = "none";
            queryClient.invalidateQueries({
              queryKey: getGetStudentSnapshotsQueryKey(sid, uid),
            });
          },
        }
      );
    },
    [] // zero deps — reads everything from refs
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages]);

  if (!sessionId) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-background text-foreground gap-4 px-6 text-center">
        <div className="w-10 h-10 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center">
          <BookOpen className="w-5 h-5 text-primary/60" />
        </div>
        <p className="text-sm text-muted-foreground">Ask your teacher for the session link.</p>
        <Link href="/" className="text-xs text-primary hover:underline">← Back</Link>
      </div>
    );
  }

  if (!joined) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-background text-foreground gap-8 px-6">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center">
            <Brain className="w-5 h-5 text-primary" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Join Classroom</h1>
          {sessionQuestion && (
            <div className="max-w-sm text-center bg-card border border-primary/20 rounded-xl px-5 py-3 mt-1">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Today's Problem</p>
              <p className="text-sm font-medium text-foreground">{sessionQuestion}</p>
            </div>
          )}
        </div>
        <form onSubmit={handleJoin} className="w-full max-w-xs flex flex-col gap-3">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Your name"
            className="w-full bg-card border border-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-primary/60 transition-colors text-center"
            autoFocus
            data-testid="input-student-name"
          />
          <button
            type="submit"
            disabled={!nameInput.trim()}
            className="w-full py-3 bg-primary/90 hover:bg-primary text-white rounded-xl font-medium text-sm disabled:opacity-40 transition-all"
            data-testid="button-join"
          >
            Join & Start Drawing
          </button>
        </form>
        <p className="text-xs text-muted-foreground">Session: <span className="font-mono font-medium text-foreground">{sessionId}</span></p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-background text-foreground overflow-hidden">
      <header className="flex items-center justify-between px-5 py-3 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center">
            <Brain className="w-4 h-4 text-primary" />
          </div>
          <span className="font-semibold tracking-tight text-sm">WRAITH Classroom</span>
          {isActive && (
            <span className="flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Watching your board
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground font-mono">{sessionId}</span>
          {captureCount > 0 && (
            <span className="text-xs text-muted-foreground">
              {captureCount} observation{captureCount !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </header>

      {sessionQuestion && (
        <div className="px-5 py-2 border-b border-border bg-primary/5 shrink-0">
          <p className="text-xs text-center text-foreground/70">
            <span className="text-muted-foreground mr-2">Solve:</span>
            <span className="font-medium">{sessionQuestion}</span>
          </p>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <StudentCanvas
          persistenceKey={`wraith-board-${sessionId}-${studentId}`}
          onCapture={handleCapture}
          onScanningChange={handleScanningChange}
          scannerLineRef={scannerLineRef}
          hintRef={hintRef}
        />

        <div className="w-[320px] border-l border-border flex flex-col bg-card shrink-0">
          {/* ── Observations feed ── */}
          <div className="flex-[2] min-h-0 flex flex-col border-b border-border">
            <div className="p-3 border-b border-border shrink-0 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Eye className="w-3.5 h-3.5 text-primary" />
                <span className="text-xs font-medium">WRAITH Sees</span>
              </div>
              <span ref={analyzeIndicatorRef} className="text-[10px] text-primary animate-pulse items-center gap-1" style={{ display: "none" }}>
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                Analyzing…
              </span>
            </div>
            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2 min-h-0" ref={obsBottomRef}>
              {observations.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <Eye className="w-6 h-6 text-muted-foreground/20" />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Start drawing — WRAITH will begin observing your work
                  </p>
                </div>
              ) : (
                [...observations].reverse().map((obs) => (
                  <div
                    key={obs.id}
                    className="bg-background border border-border rounded-lg p-2.5 flex flex-col gap-1.5"
                    data-testid={`obs-${obs.id}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border shrink-0 ${
                          ACTIVITY_COLORS[obs.activity] ?? ACTIVITY_COLORS.other
                        }`}
                      >
                        {ACTIVITY_LABELS[obs.activity] ?? "Working"}
                      </span>
                      <span className="text-[9px] text-muted-foreground shrink-0">
                        {new Date(obs.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <p className="text-[11px] text-foreground/80 leading-relaxed">
                      {obs.description}
                    </p>
                    {obs.confusion_signals && (
                      <div className="flex items-start gap-1.5 bg-amber-500/5 border border-amber-500/20 rounded-md px-2 py-1.5 mt-0.5">
                        <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                        <span className="text-[10px] text-amber-400/90 leading-relaxed">
                          {obs.confusion_signals}
                        </span>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* ── Ask WRAITH chat ── */}
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-3 border-b border-border shrink-0">
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span className="text-xs font-medium">Ask WRAITH</span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">WRAITH has been watching your board.</p>
            </div>

            <div
              className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5 min-h-0"
              ref={bottomRef}
            >
              {chat.messages.length === 0 ? (
                <div className="flex flex-col gap-1.5 pt-2">
                  {["Why isn't this working?", "Am I on the right track?", "What should I try next?"].map((p) => (
                    <button
                      key={p}
                      onClick={() => chat.setInput(p)}
                      className="text-left text-xs text-muted-foreground hover:text-primary px-3 py-2 rounded-lg border border-border hover:border-primary/40 hover:bg-primary/5 transition-all"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              ) : (
                chat.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1 ${m.role === "user" ? "items-end" : "items-start"}`}
                    data-testid={`message-${m.id}`}
                  >
                    <span className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      {m.role === "user" ? name : "WRAITH"}
                    </span>
                    <div
                      className={`text-xs leading-relaxed rounded-xl px-3 py-2 max-w-[92%] ${
                        m.role === "user"
                          ? "bg-primary/20 border border-primary/30 text-foreground"
                          : "bg-background border border-border text-foreground/80"
                      } ${m.pending ? "animate-pulse" : ""}`}
                    >
                      {m.text}
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={chat.submit} className="flex gap-2 p-3 border-t border-border shrink-0">
              <input
                type="text"
                value={chat.input}
                onChange={(e) => chat.setInput(e.target.value)}
                placeholder="Ask WRAITH..."
                className="flex-1 bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-primary/60 transition-colors"
                disabled={chat.isPending}
                data-testid="input-ask"
              />
              <button
                type="submit"
                disabled={!chat.input.trim() || chat.isPending}
                className="px-3 py-2 bg-primary/20 border border-primary/40 rounded-lg hover:bg-primary/30 disabled:opacity-40 transition-all text-primary"
                data-testid="button-ask"
              >
                {chat.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Teacher Dashboard ─────────────────────────────────────────────────────

function TeacherDashboard() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [selectedStudent, setSelectedStudent] = useState<string>("__all__");
  const [demoSeeded, setDemoSeeded] = useState(false);
  const [, navigate] = useLocation();
  const chat = useChat(sessionId, selectedStudent === "__all__" ? undefined : selectedStudent);
  const resolveStudent = useResolveStudent();
  const seedDemo = useSeedDemoSession();
  const bottomRef = useRef<HTMLDivElement>(null);

  const { data: sessionData } = useGetSessionStudents(sessionId, {
    query: {
      enabled: !!sessionId,
      refetchInterval: 3000,
      queryKey: getGetSessionStudentsQueryKey(sessionId),
    },
  });

  const students = sessionData?.students ?? [];
  const question = sessionData?.question ?? "";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages]);

  // ── Chart data ────────────────────────────────────────────────────────

  const activityDistribution = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of students) {
      const act = s.activity ?? "idle";
      counts[act] = (counts[act] ?? 0) + 1;
    }
    return Object.entries(counts).map(([name, value]) => ({ name: ACTIVITY_LABELS[name] ?? name, value, key: name }));
  }, [students]);

  const confusionData = useMemo(() => {
    return students
      .filter((s) => s.observationCount > 0)
      .map((s) => ({
        name: s.name.split(" ")[0],
        count: (s as any).confusionCount ?? 0,
      }));
  }, [students]);

  const participationData = useMemo(() => {
    if (students.length === 0) return [];
    return students.map((s) => ({
      name: s.name.split(" ")[0],
      lastActive: s.lastActive ? Math.round((Date.now() - s.lastActive) / 1000) : 999,
    })).sort((a, b) => a.lastActive - b.lastActive);
  }, [students]);

  const handleResolve = (studentId: string) => {
    resolveStudent.mutate(
      { sessionId, studentId },
      {
        onSuccess: () =>
          queryClient.invalidateQueries({ queryKey: getGetSessionStudentsQueryKey(sessionId) }),
      }
    );
  };

  const studentLink = `${window.location.origin}${import.meta.env.BASE_URL}student?session=${sessionId}`;
  const stuckStudents = students.filter((s) => s.isStuck && !s.resolved);

  return (
    <div className="flex flex-col h-screen bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-3 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center">
            <Users className="w-4 h-4 text-primary" />
          </div>
          <div>
            <span className="font-semibold tracking-tight text-sm">Teacher Dashboard</span>
            <span className="ml-2 font-mono text-xs text-muted-foreground">{sessionId}</span>
          </div>
          {stuckStudents.length > 0 && (
            <span className="flex items-center gap-1.5 text-xs text-red-400 ml-2">
              <Bell className="w-3 h-3" />
              {stuckStudents.length} need{stuckStudents.length === 1 ? "s" : ""} help
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-xs text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            {students.length} student{students.length !== 1 ? "s" : ""}
          </span>
          <button
            onClick={() => {
              navigator.clipboard.writeText(studentLink).catch(() => {});
            }}
            className="text-xs text-muted-foreground hover:text-foreground px-3 py-1.5 border border-border rounded-md hover:border-primary/40 transition-colors"
            title={studentLink}
          >
            Copy student link
          </button>
          <button
            onClick={() => {
              if (seedDemo.isPending) return;
              seedDemo.mutate(
                { sessionId },
                {
                  onSuccess: () => {
                    setDemoSeeded(true);
                    queryClient.invalidateQueries({
                      queryKey: getGetSessionStudentsQueryKey(sessionId),
                    });
                  },
                }
              );
            }}
            disabled={seedDemo.isPending}
            className="flex items-center gap-1.5 text-xs text-violet-400 hover:text-violet-300 px-3 py-1.5 border border-violet-500/30 hover:border-violet-500/60 bg-violet-500/5 hover:bg-violet-500/10 rounded-md transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            title="Seed this session with 4 simulated students for demo purposes"
            data-testid="button-load-demo"
          >
            {seedDemo.isPending ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <FlaskConical className="w-3 h-3" />
            )}
            {demoSeeded ? "Demo loaded" : "Load Demo Data"}
          </button>
          <button
            onClick={() => navigate("/")}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors px-3 py-1.5 border border-border rounded-md hover:border-primary/40"
          >
            <Plus className="w-3 h-3" />
            New Session
          </button>
        </div>
      </header>

      {/* Question bar */}
      {question && (
        <div className="px-5 py-2 border-b border-border bg-primary/5 shrink-0">
          <p className="text-xs text-center text-foreground/70">
            <span className="text-muted-foreground mr-2">Session question:</span>
            <span className="font-medium">{question}</span>
          </p>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {/* Main content */}
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-6">
          {/* Student grid */}
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Eye className="w-3.5 h-3.5 text-primary" />
              <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                Student Boards
              </span>
            </div>

            {students.length === 0 ? (
              <div className="flex flex-col items-center gap-4 py-16 text-center">
                <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                  <Users className="w-6 h-6 text-primary/40" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground/60">Waiting for students</p>
                  <p className="text-xs text-muted-foreground mt-1">Share the student link above so they can join.</p>
                </div>
                <div className="bg-card border border-border rounded-lg px-4 py-2.5 text-xs font-mono text-muted-foreground break-all max-w-sm">
                  {studentLink}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {students.map((s) => (
                  <div
                    key={s.studentId}
                    className={`relative rounded-xl border ${
                      s.isStuck && !s.resolved
                        ? "border-red-500/40 bg-red-500/5"
                        : "border-border bg-card"
                    } p-4 flex flex-col gap-2.5`}
                    data-testid={`student-card-${s.studentId}`}
                  >
                    {s.isStuck && !s.resolved && (
                      <div className="flex items-center gap-1.5 text-[10px] font-medium text-red-400 bg-red-500/10 border border-red-500/20 rounded-md px-2 py-1 self-start">
                        <Bell className="w-3 h-3" />
                        Needs help
                      </div>
                    )}
                    {s.resolved && (
                      <div className="flex items-center gap-1.5 text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-md px-2 py-1 self-start">
                        <CheckCircle2 className="w-3 h-3" />
                        Addressed
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm truncate">{s.name}</span>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border shrink-0 ${
                          ACTIVITY_COLORS[s.activity] ?? ACTIVITY_COLORS.other
                        }`}
                      >
                        {ACTIVITY_LABELS[s.activity] ?? "Working"}
                      </span>
                    </div>

                    {s.lastObservation && (
                      <p className="text-[11px] text-foreground/70 leading-relaxed line-clamp-2">
                        {s.lastObservation}
                      </p>
                    )}

                    {s.confusionSignals && (
                      <div className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                        <span className="text-[10px] text-amber-400/80 leading-relaxed line-clamp-2">
                          {s.confusionSignals}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between mt-auto pt-1">
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {s.observationCount} obs
                        {s.lastActive
                          ? ` · ${Math.round((Date.now() - s.lastActive) / 1000)}s ago`
                          : ""}
                      </span>
                      {s.isStuck && !s.resolved && (
                        <button
                          onClick={() => handleResolve(s.studentId)}
                          className="text-[10px] px-2 py-1 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-md hover:bg-emerald-500/20 transition-all"
                          data-testid={`btn-resolve-${s.studentId}`}
                        >
                          Talk to student
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Charts */}
          {students.length > 0 && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                  Class Analytics
                </span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Activity distribution */}
                <div className="bg-card border border-border rounded-xl p-4 flex flex-col gap-3">
                  <p className="text-xs font-medium text-muted-foreground">Activity Distribution</p>
                  {activityDistribution.length > 0 ? (
                    <ResponsiveContainer width="100%" height={140}>
                      <PieChart>
                        <Pie
                          data={activityDistribution}
                          cx="50%"
                          cy="50%"
                          innerRadius={35}
                          outerRadius={55}
                          paddingAngle={2}
                          dataKey="value"
                        >
                          {activityDistribution.map((entry) => (
                            <Cell
                              key={entry.key}
                              fill={CHART_ACTIVITY_COLORS[entry.key] ?? "#475569"}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{ background: "hsl(222 40% 7%)", border: "1px solid hsl(222 30% 14%)", borderRadius: "8px", fontSize: "11px" }}
                          itemStyle={{ color: "hsl(213 31% 91%)" }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-[140px] flex items-center justify-center text-xs text-muted-foreground">No data yet</div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {activityDistribution.map((e) => (
                      <span key={e.key} className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        <span
                          className="w-2 h-2 rounded-full inline-block"
                          style={{ background: CHART_ACTIVITY_COLORS[e.key] ?? "#475569" }}
                        />
                        {e.name}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Confusion signals per student */}
                <div className="bg-card border border-border rounded-xl p-4 flex flex-col gap-3">
                  <p className="text-xs font-medium text-muted-foreground">Confusion Signals</p>
                  {confusionData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={160}>
                      <BarChart data={confusionData} margin={{ top: 4, right: 4, bottom: 4, left: -20 }}>
                        <XAxis dataKey="name" tick={{ fontSize: 10, fill: "hsl(215 20% 50%)" }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: "hsl(215 20% 50%)" }} axisLine={false} tickLine={false} allowDecimals={false} />
                        <Tooltip
                          contentStyle={{ background: "hsl(222 40% 7%)", border: "1px solid hsl(222 30% 14%)", borderRadius: "8px", fontSize: "11px" }}
                          itemStyle={{ color: "hsl(213 31% 91%)" }}
                        />
                        <Bar dataKey="count" fill="#f59e0b" radius={[4, 4, 0, 0]} name="Confusion signals" />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-[160px] flex items-center justify-center text-xs text-muted-foreground">No data yet</div>
                  )}
                </div>

                {/* Last active timeline */}
                <div className="bg-card border border-border rounded-xl p-4 flex flex-col gap-3">
                  <p className="text-xs font-medium text-muted-foreground">Last Active (seconds ago)</p>
                  {participationData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={160}>
                      <BarChart data={participationData} layout="vertical" margin={{ top: 4, right: 10, bottom: 4, left: 4 }}>
                        <XAxis type="number" tick={{ fontSize: 10, fill: "hsl(215 20% 50%)" }} axisLine={false} tickLine={false} />
                        <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: "hsl(215 20% 50%)" }} axisLine={false} tickLine={false} width={45} />
                        <Tooltip
                          contentStyle={{ background: "hsl(222 40% 7%)", border: "1px solid hsl(222 30% 14%)", borderRadius: "8px", fontSize: "11px" }}
                          itemStyle={{ color: "hsl(213 31% 91%)" }}
                          formatter={(v: number) => [`${v}s ago`, "Last active"]}
                        />
                        <Bar dataKey="lastActive" fill="#6366f1" radius={[0, 4, 4, 0]} name="Seconds since last draw" />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-[160px] flex items-center justify-center text-xs text-muted-foreground">No data yet</div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Ask WRAITH sidebar */}
        <div className="w-[340px] border-l border-border flex flex-col bg-card shrink-0">
          <div className="p-4 border-b border-border">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <span className="text-sm font-medium">Ask WRAITH</span>
            </div>
            {students.length > 0 && (
              <div className="relative mt-2">
                <select
                  value={selectedStudent}
                  onChange={(e) => setSelectedStudent(e.target.value)}
                  className="w-full appearance-none bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-primary/60 pr-7 transition-colors"
                  data-testid="select-student"
                >
                  <option value="__all__">Whole class</option>
                  {students.map((s) => (
                    <option key={s.studentId} value={s.studentId}>{s.name}</option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            )}
          </div>

          <div className="p-3 border-b border-border flex flex-col gap-1.5">
            {[
              "What should I address right now?",
              "Who is most confused?",
              "Summarize this session so far",
            ].map((prompt) => (
              <button
                key={prompt}
                onClick={() => chat.setInput(prompt)}
                className="text-left text-xs text-muted-foreground hover:text-primary px-3 py-2 rounded-md border border-border hover:border-primary/40 hover:bg-primary/5 transition-all"
                data-testid={`quick-prompt-${prompt.slice(0, 20)}`}
              >
                {prompt}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 min-h-0">
            {chat.messages.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Use a quick prompt or type your own question.
              </p>
            ) : (
              chat.messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-1 ${m.role === "user" ? "items-end" : "items-start"}`}
                  data-testid={`teacher-message-${m.id}`}
                >
                  <span className="text-[9px] uppercase tracking-widest text-muted-foreground">
                    {m.role === "user" ? "You" : "WRAITH"}
                  </span>
                  <div
                    className={`text-xs leading-relaxed rounded-xl px-3 py-2.5 max-w-[92%] ${
                      m.role === "user"
                        ? "bg-primary/20 border border-primary/30 text-foreground"
                        : "bg-background border border-border text-foreground/80"
                    } ${m.pending ? "animate-pulse" : ""}`}
                  >
                    {m.text}
                  </div>
                  {m.context_used && m.context_used.length > 0 && (
                    <span className="text-[9px] text-muted-foreground/50">
                      {m.context_used.length} obs referenced
                    </span>
                  )}
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          <form onSubmit={chat.submit} className="flex gap-2 p-3 border-t border-border shrink-0">
            <input
              type="text"
              value={chat.input}
              onChange={(e) => chat.setInput(e.target.value)}
              placeholder={selectedStudent === "__all__" ? "Ask about your class..." : "Ask about this student..."}
              className="flex-1 bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-primary/60 transition-colors"
              disabled={chat.isPending}
              data-testid="input-teacher-ask"
            />
            <button
              type="submit"
              disabled={!chat.input.trim() || chat.isPending}
              className="px-3 py-2 bg-primary/20 border border-primary/40 rounded-lg hover:bg-primary/30 disabled:opacity-40 transition-all text-primary"
              data-testid="button-teacher-ask"
            >
              {chat.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ── Utilities ─────────────────────────────────────────────────────────────

function randomId(): string {
  return Math.random().toString(36).slice(2, 10);
}

// ── Root ──────────────────────────────────────────────────────────────────

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
        <Switch>
          <Route path="/" component={TeacherLanding} />
          <Route path="/teacher" component={TeacherLanding} />
          <Route path="/teacher/:sessionId" component={TeacherDashboard} />
          <Route path="/student" component={StudentJoinView} />
        </Switch>
      </WouterRouter>
      <Toaster />
    </QueryClientProvider>
  );
}

export default App;

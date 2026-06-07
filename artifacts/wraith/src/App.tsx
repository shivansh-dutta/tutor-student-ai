import { useState, useEffect, useCallback, useRef } from "react";
import { Switch, Route, Router as WouterRouter, Link } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Tldraw, useEditor } from "tldraw";
import "tldraw/tldraw.css";
import { Toaster } from "@/components/ui/toaster";
import {
  useAnalyzeScreen,
  useAskWraith,
  useGetWraithContext,
  getGetWraithContextQueryKey,
} from "@workspace/api-client-react";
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
} from "lucide-react";

const queryClient = new QueryClient();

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

// ── Canvas capture component (must live inside <Tldraw>) ──────────────────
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
    const PAUSE_MS = 5000; // capture 5 s after the last change

    const capture = async () => {
      const shapes = editor.getCurrentPageShapes();
      if (shapes.length === 0) {
        onScanningChangeRef.current(false);
        return;
      }

      try {
        const { blob } = await editor.toImage(shapes, {
          format: "jpeg",
          quality: 0.7,
        });
        const arrayBuffer = await blob.arrayBuffer();
        const uint8 = new Uint8Array(arrayBuffer);
        let binary = "";
        for (let i = 0; i < uint8.byteLength; i++) {
          binary += String.fromCharCode(uint8[i]);
        }
        onCaptureRef.current(btoa(binary));
      } catch {
        // Canvas empty or export failed — skip silently
      } finally {
        onScanningChangeRef.current(false);
      }
    };

    const scheduleCapture = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      onScanningChangeRef.current(true);
      debounceTimer = setTimeout(capture, PAUSE_MS);
    };

    // Listen to any document-level store changes (shapes added, moved, edited)
    const unsub = editor.store.listen(scheduleCapture, { scope: "document" });

    return () => {
      unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [editor]);

  return null;
}

// ── Chat hook shared between views ────────────────────────────────────────
function useChat() {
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
        { data: { question } },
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
    [input, askWraith]
  );

  return { messages, input, setInput, submit, isPending: askWraith.isPending };
}

// ── Student view ──────────────────────────────────────────────────────────
function StudentView() {
  const [captureCount, setCaptureCount] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const analyzeScreen = useAnalyzeScreen();
  const chat = useChat();
  const bottomRef = useRef<HTMLDivElement>(null);

  const { data: contextData } = useGetWraithContext({
    query: { refetchInterval: 5000, queryKey: getGetWraithContextQueryKey() },
  });

  const snapshots = contextData?.snapshots ?? [];
  const isActive = captureCount > 0;

  const handleCapture = useCallback(
    (base64: string) => {
      analyzeScreen.mutate(
        { data: { image: base64, mimeType: "image/png" } },
        {
          onSuccess: () => setCaptureCount((n) => n + 1),
        }
      );
    },
    [analyzeScreen]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages]);

  return (
    <div className="flex flex-col h-screen bg-background text-foreground overflow-hidden">
      {/* Header */}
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
          {captureCount > 0 && (
            <span className="text-xs text-muted-foreground">
              {captureCount} observation{captureCount !== 1 ? "s" : ""}
            </span>
          )}
          <Link
            href="/teacher"
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors px-3 py-1.5 border border-border rounded-md hover:border-primary/40"
          >
            <Users className="w-3 h-3" />
            Teacher View
          </Link>
        </div>
      </header>

      {/* Main content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Whiteboard */}
        <div className="flex-1 relative">
          <div className="absolute inset-0">
            <Tldraw persistenceKey="wraith-student-board">
              <CanvasWatcher onCapture={handleCapture} onScanningChange={setIsScanning} />
            </Tldraw>
          </div>
          {!isActive && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none z-10">
              <div className="flex items-center gap-2 bg-card/90 backdrop-blur border border-primary/30 rounded-full px-4 py-2 text-xs text-muted-foreground shadow-lg">
                <Eye className="w-3 h-3 text-primary animate-pulse" />
                Start drawing — WRAITH will begin observing in a moment
              </div>
            </div>
          )}
          {isScanning && (
            <div className="scanner-line" />
          )}
        </div>

        {/* Right sidebar */}
        <div className="w-[340px] border-l border-border flex flex-col bg-card shrink-0">
          {/* Observations */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 min-h-0">
            <div className="flex items-center gap-2 mb-1">
              <Eye className="w-3.5 h-3.5 text-primary" />
              <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                What WRAITH sees
              </span>
            </div>

            {snapshots.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                  <BookOpen className="w-5 h-5 text-primary/50" />
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Start drawing on the whiteboard.<br />WRAITH will observe and build context about your work.
                </p>
              </div>
            ) : (
              snapshots.map((snap, idx) => (
                <div
                  key={snap.id}
                  className="slide-in rounded-lg border border-border bg-background/50 p-3 flex flex-col gap-1.5"
                  style={{ opacity: Math.max(0.35, 1 - idx * 0.12) }}
                  data-testid={`observation-card-${snap.id}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                        ACTIVITY_COLORS[snap.activity] ?? ACTIVITY_COLORS.other
                      }`}
                    >
                      {ACTIVITY_LABELS[snap.activity] ?? "Working"}
                    </span>
                    <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" />
                      {new Date(snap.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-foreground/80 line-clamp-3">
                    {snap.description}
                  </p>
                  {(snap as any).confusion_signals && (
                    <div className="flex items-start gap-1.5 mt-0.5">
                      <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                      <span className="text-[11px] text-amber-400/80 leading-relaxed">
                        {(snap as any).confusion_signals}
                      </span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Chat */}
          <div className="border-t border-border flex flex-col shrink-0">
            <div
              className="overflow-y-auto max-h-[260px] p-4 flex flex-col gap-3"
              ref={bottomRef}
            >
              {chat.messages.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Sparkles className="w-3.5 h-3.5 text-primary/50" />
                  Ask anything about your work — WRAITH already has context.
                </div>
              ) : (
                chat.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1 ${
                      m.role === "user" ? "items-end" : "items-start"
                    }`}
                    data-testid={`message-${m.id}`}
                  >
                    <span className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      {m.role === "user" ? "You" : "WRAITH"}
                    </span>
                    <div
                      className={`text-xs leading-relaxed rounded-lg px-3 py-2 max-w-[90%] ${
                        m.role === "user"
                          ? "bg-primary/20 border border-primary/30 text-foreground"
                          : "bg-background border border-border text-foreground/80"
                      } ${m.pending ? "animate-pulse" : ""}`}
                    >
                      {m.text}
                    </div>
                    {m.context_used && m.context_used.length > 0 && (
                      <span className="text-[9px] text-muted-foreground/50">
                        {m.context_used.length} observation{m.context_used.length !== 1 ? "s" : ""} used
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={chat.submit}
              className="flex gap-2 p-3 border-t border-border"
            >
              <input
                type="text"
                value={chat.input}
                onChange={(e) => chat.setInput(e.target.value)}
                placeholder="Ask WRAITH anything..."
                className="flex-1 bg-background border border-border rounded-md px-3 py-2 text-xs focus:outline-none focus:border-primary/60 transition-colors"
                disabled={chat.isPending}
                data-testid="input-ask"
              />
              <button
                type="submit"
                disabled={!chat.input.trim() || chat.isPending}
                className="px-3 py-2 bg-primary/20 border border-primary/40 rounded-md hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center gap-1.5 text-xs text-primary"
                data-testid="button-ask"
              >
                {chat.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Teacher view ──────────────────────────────────────────────────────────
function TeacherView() {
  const chat = useChat();
  const bottomRef = useRef<HTMLDivElement>(null);

  const { data: contextData } = useGetWraithContext({
    query: { refetchInterval: 3000, queryKey: getGetWraithContextQueryKey() },
  });

  const snapshots = contextData?.snapshots ?? [];
  const stuckSnapshots = snapshots.filter((s) => s.activity === "stuck");
  const latestActivity = snapshots[snapshots.length - 1];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages]);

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
            <span className="ml-2 text-xs text-muted-foreground">WRAITH</span>
          </div>
        </div>
        <div className="flex items-center gap-4">
          {latestActivity && (
            <span className="flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live — last update {new Date(latestActivity.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <Link
            href="/"
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors px-3 py-1.5 border border-border rounded-md hover:border-primary/40"
          >
            <BookOpen className="w-3 h-3" />
            Student Board
          </Link>
        </div>
      </header>

      {/* Stats bar */}
      {snapshots.length > 0 && (
        <div className="flex items-center gap-6 px-5 py-2.5 border-b border-border bg-card/50 shrink-0">
          <div className="flex items-center gap-2 text-xs">
            <Eye className="w-3.5 h-3.5 text-primary" />
            <span className="text-muted-foreground">Observations:</span>
            <span className="font-medium">{snapshots.length}</span>
          </div>
          {stuckSnapshots.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-amber-400">
                Student may be stuck — {stuckSnapshots.length} signal{stuckSnapshots.length !== 1 ? "s" : ""} detected
              </span>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs ml-auto">
            <span className="text-muted-foreground">Current:</span>
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] ${
                ACTIVITY_COLORS[latestActivity?.activity ?? "other"] ?? ACTIVITY_COLORS.other
              }`}
            >
              {ACTIVITY_LABELS[latestActivity?.activity ?? "other"] ?? "Working"}
            </span>
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Observation feed */}
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-3">
          <div className="flex items-center gap-2 mb-1">
            <Eye className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              Live Observation Feed
            </span>
          </div>

          {snapshots.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-20 text-center">
              <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                <BookOpen className="w-6 h-6 text-primary/40" />
              </div>
              <div>
                <p className="text-sm font-medium text-foreground/60">No observations yet</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Students need to open the Student Board and start drawing.
                </p>
              </div>
              <Link
                href="/"
                className="text-xs text-primary hover:underline"
              >
                Open Student Board
              </Link>
            </div>
          ) : (
            [...snapshots].reverse().map((snap, idx) => (
              <div
                key={snap.id}
                className="slide-in rounded-xl border border-border bg-card p-4 flex flex-col gap-2"
                style={{ opacity: Math.max(0.4, 1 - idx * 0.08) }}
                data-testid={`teacher-observation-${snap.id}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                      ACTIVITY_COLORS[snap.activity] ?? ACTIVITY_COLORS.other
                    }`}
                  >
                    {ACTIVITY_LABELS[snap.activity] ?? "Working"}
                  </span>
                  <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Clock className="w-3 h-3" />
                    {new Date(snap.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                <p className="text-sm leading-relaxed text-foreground/80">
                  {snap.description}
                </p>

                {snap.raw_text && (
                  <div className="text-xs font-mono bg-background/60 rounded-md px-3 py-2 text-muted-foreground border border-border">
                    {snap.raw_text}
                  </div>
                )}

                {(snap as any).confusion_signals && (
                  <div className="flex items-start gap-2 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2 mt-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span className="text-xs text-amber-400/90 leading-relaxed">
                      {(snap as any).confusion_signals}
                    </span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Ask WRAITH panel */}
        <div className="w-[360px] border-l border-border flex flex-col bg-card shrink-0">
          <div className="p-4 border-b border-border">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <span className="text-sm font-medium">Ask WRAITH</span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Ask about what your students are doing. WRAITH has been watching.
            </p>
          </div>

          {/* Quick prompts */}
          <div className="p-3 border-b border-border flex flex-col gap-1.5">
            {[
              "What should I address right now?",
              "Where is the student getting stuck?",
              "Summarize this session so far",
            ].map((prompt) => (
              <button
                key={prompt}
                onClick={() => {
                  chat.setInput(prompt);
                }}
                className="text-left text-xs text-muted-foreground hover:text-primary px-3 py-2 rounded-md border border-border hover:border-primary/40 hover:bg-primary/5 transition-all"
                data-testid={`quick-prompt-${prompt.slice(0, 20)}`}
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Chat messages */}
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
                      {m.context_used.length} observation{m.context_used.length !== 1 ? "s" : ""} referenced
                    </span>
                  )}
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={chat.submit}
            className="flex gap-2 p-3 border-t border-border shrink-0"
          >
            <input
              type="text"
              value={chat.input}
              onChange={(e) => chat.setInput(e.target.value)}
              placeholder="Ask about your students..."
              className="flex-1 bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-primary/60 transition-colors"
              disabled={chat.isPending}
              data-testid="input-teacher-ask"
            />
            <button
              type="submit"
              disabled={!chat.input.trim() || chat.isPending}
              className="px-3 py-2 bg-primary/20 border border-primary/40 rounded-lg hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center gap-1.5 text-primary"
              data-testid="button-teacher-ask"
            >
              {chat.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ── Root ──────────────────────────────────────────────────────────────────
function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
        <Switch>
          <Route path="/" component={StudentView} />
          <Route path="/teacher" component={TeacherView} />
        </Switch>
      </WouterRouter>
      <Toaster />
    </QueryClientProvider>
  );
}

export default App;

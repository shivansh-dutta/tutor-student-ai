import React, { useState, useEffect, useRef, useCallback } from "react";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { useToast } from "@/hooks/use-toast";
import {
  useAnalyzeScreen,
  useAskWraith,
  useGetWraithContext,
  getGetWraithContextQueryKey,
} from "@workspace/api-client-react";
import { Eye, Ghost, Loader2, Send, Terminal, AlertTriangle } from "lucide-react";

const queryClient = new QueryClient();

type Message = {
  id: string;
  role: "user" | "wraith";
  text: string;
  context_used?: string[];
  pending?: boolean;
};

function WraithApp() {
  const [isActive, setIsActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const intervalRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  
  const { toast } = useToast();
  
  const analyzeScreen = useAnalyzeScreen();
  const askWraith = useAskWraith();
  
  const { data: contextData } = useGetWraithContext({
    query: {
      refetchInterval: 10000,
      queryKey: getGetWraithContextQueryKey()
    }
  });

  const stopWatching = useCallback(() => {
    if (intervalRef.current) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsActive(false);
  }, []);

  const startWatching = async () => {
    try {
      setError(null);
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 } });
      streamRef.current = stream;
      
      stream.getVideoTracks()[0].onended = () => {
        stopWatching();
        toast({ title: "Observation Terminated", description: "Screen stream ended." });
      };

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setIsActive(true);

      const captureFrame = () => {
        if (!videoRef.current) return;
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(videoRef.current, 0, 0, 1280, 720);
          const base64 = canvas.toDataURL("image/jpeg", 0.5).split(",")[1];
          if (base64) {
            analyzeScreen.mutate({ data: { image: base64 } }, {
              onError: (err) => {
                console.error("Analysis failed", err);
              }
            });
          }
        }
      };

      captureFrame(); // Initial capture
      
      intervalRef.current = window.setInterval(captureFrame, 30000);
      
    } catch (err: any) {
      console.error(err);
      setError("Permission denied or capture failed.");
      setIsActive(false);
    }
  };

  useEffect(() => {
    return () => {
      stopWatching();
    };
  }, [stopWatching]);

  const handleAsk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || askWraith.isPending) return;
    
    const question = input.trim();
    setInput("");
    
    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      text: question
    };
    
    const pendingId = (Date.now() + 1).toString();
    const pendingMessage: Message = {
      id: pendingId,
      role: "wraith",
      text: "wraith is thinking...",
      pending: true
    };
    
    setMessages(prev => [...prev, userMessage, pendingMessage]);
    
    askWraith.mutate({ data: { question } }, {
      onSuccess: (data) => {
        setMessages(prev => prev.map(m => 
          m.id === pendingId 
            ? { ...m, text: data.answer, context_used: data.context_used, pending: false } 
            : m
        ));
      },
      onError: () => {
        setMessages(prev => prev.map(m => 
          m.id === pendingId 
            ? { ...m, text: "Error connecting to the void.", pending: false } 
            : m
        ));
      }
    });
  };

  const snapshots = contextData?.snapshots || [];

  return (
    <div className={`min-h-screen w-full flex bg-background text-foreground font-mono overflow-hidden ${isActive ? 'watching crt-flicker' : ''}`}>
      <div className="ghost-scanline"></div>
      <div className="scanner"></div>
      
      <video ref={videoRef} className="hidden" muted playsInline />

      {/* Left Sidebar */}
      <div className="w-[280px] border-r border-border flex flex-col bg-background/90 z-10 relative backdrop-blur-sm">
        <div className="p-6 border-b border-border">
          <div className="flex items-center gap-3 mb-6">
            <Ghost className={`w-6 h-6 ${isActive ? 'text-white' : 'text-muted-foreground'}`} />
            <h1 className="text-xl font-bold tracking-widest uppercase">WRAITH</h1>
          </div>
          
          <button
            onClick={isActive ? stopWatching : startWatching}
            className={`w-full py-3 px-4 font-bold tracking-widest uppercase transition-all duration-300 flex items-center justify-center gap-2 border ${
              isActive 
                ? "bg-white text-black border-white hover:bg-gray-200 shadow-[0_0_15px_rgba(255,255,255,0.5)]" 
                : "bg-transparent text-white border-border hover:border-white hover:bg-white/5"
            }`}
          >
            {isActive ? (
              <>
                <div className="w-2 h-2 rounded-full bg-black animate-pulse" />
                Watching
              </>
            ) : (
              <>
                <Eye className="w-4 h-4" />
                Activate
              </>
            )}
          </button>
          
          {error && (
            <div className="mt-4 text-xs text-destructive flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          <h2 className="text-xs uppercase tracking-widest text-muted-foreground mb-2 flex items-center gap-2">
            <Terminal className="w-3 h-3" />
            Context Feed
          </h2>
          
          {!isActive && snapshots.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-8 opacity-50">
              ACTIVATE WRAITH TO BEGIN OBSERVATION
            </div>
          ) : (
            snapshots.map((snap, idx) => (
              <div 
                key={snap.id} 
                className={`text-xs border-l-2 border-border pl-3 py-1 transition-opacity duration-500`}
                style={{ opacity: Math.max(0.2, 1 - idx * 0.15) }}
              >
                <div className="text-muted-foreground mb-1">
                  {new Date(snap.timestamp).toLocaleTimeString([], { hour12: false })}
                  <span className="ml-2 uppercase text-[10px] bg-white/10 px-1 py-0.5">{snap.activity}</span>
                </div>
                <div className="line-clamp-2 leading-relaxed">
                  {snap.description}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main Area */}
      <div className="flex-1 flex flex-col relative z-10">
        <div className="flex-1 overflow-y-auto p-8 flex flex-col gap-6">
          {messages.length === 0 ? (
            <div className="m-auto text-center opacity-30 pointer-events-none flex flex-col items-center gap-4">
              <Ghost className="w-16 h-16" />
              <p className="tracking-widest uppercase text-sm">Waiting for inquiry</p>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`flex flex-col max-w-3xl ${m.role === 'user' ? 'ml-auto items-end' : 'mr-auto items-start'}`}>
                <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
                  {m.role === 'user' ? 'YOU' : 'WRAITH'}
                </div>
                <div className={`p-4 text-sm leading-relaxed ${
                  m.role === 'user' 
                    ? 'bg-white/10 border border-white/20 text-white' 
                    : 'bg-transparent border border-border text-gray-300'
                } ${m.pending ? 'animate-pulse' : ''}`}>
                  {m.text}
                </div>
                
                {m.context_used && m.context_used.length > 0 && (
                  <div className="mt-2 text-[10px] text-muted-foreground flex items-center gap-1 opacity-50 hover:opacity-100 transition-opacity">
                    <Terminal className="w-3 h-3" />
                    Retrieved {m.context_used.length} context moment{m.context_used.length !== 1 ? 's' : ''}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <div className="p-6 border-t border-border bg-background/80 backdrop-blur">
          <form onSubmit={handleAsk} className="flex gap-4 max-w-3xl mx-auto">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything. I already have context."
              className="flex-1 bg-transparent border-b border-border focus:border-white outline-none px-2 py-3 text-sm transition-colors"
              disabled={askWraith.isPending}
            />
            <button 
              type="submit" 
              disabled={!input.trim() || askWraith.isPending}
              className="px-6 border border-border hover:border-white hover:bg-white/10 disabled:opacity-50 disabled:hover:bg-transparent transition-all flex items-center gap-2 text-sm uppercase tracking-widest"
            >
              {askWraith.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Transmit
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
        <Switch>
          <Route path="/" component={WraithApp} />
        </Switch>
      </WouterRouter>
      <Toaster />
    </QueryClientProvider>
  );
}

export default App;

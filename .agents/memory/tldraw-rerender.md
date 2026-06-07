---
name: tldraw re-render fix
description: Why React state updates inside StudentJoinView disturb the tldraw canvas, and how to avoid it.
---

## Rule
Do NOT use React `useState` for high-frequency UI toggles (scanning indicator, spinner) that live in the same component as `<Tldraw>`. Use refs + direct DOM manipulation instead.

**Why:** `setIsScanning(true)` in `StudentJoinView` triggers a full React re-render of the component tree, including `<Tldraw>`. On some frames tldraw loses its rendered state ("whiteboard disappears"). This is a tldraw v5 sensitivity to parent re-renders.

**How to apply:** Create `useRef<HTMLDivElement>` / `useRef<HTMLSpanElement>` for any indicator that toggles on capture ticks. Write a stable `useCallback` (no deps) that mutates `.style.opacity` or `.style.display` directly. Pass this callback as `onScanningChange` to `CanvasWatcher`. Always render these indicator elements in the DOM (never conditionally mount/unmount them).

**Pattern used:**
```tsx
const scannerLineRef = useRef<HTMLDivElement>(null);
const analyzeIndicatorRef = useRef<HTMLSpanElement>(null);
const handleScanningChange = useCallback((scanning: boolean) => {
  if (scannerLineRef.current) scannerLineRef.current.style.opacity = scanning ? "1" : "0";
  if (analyzeIndicatorRef.current) analyzeIndicatorRef.current.style.display = scanning ? "flex" : "none";
}, []);
```

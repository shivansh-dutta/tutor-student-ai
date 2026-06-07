---
name: tldraw stability
description: How to prevent tldraw canvas from disappearing/flickering due to parent React re-renders.
---

## Rule
Wrap `<Tldraw>` in a `memo()`-isolated child component. All props passed to it must be stable (zero-dep `useCallback` or refs).

**Why:** Any React state update in the parent (polls, captureCount, observations) triggers a re-render that disturbs tldraw's internal state, causing the canvas to go blank ("whiteboard disappears when drawing").

**How to apply:**
1. Create `const StudentCanvas = memo(function StudentCanvas({ persistenceKey, onCapture, onScanningChange, scannerLineRef, hintRef }) { ... })`.
2. For callbacks passed as props, use `useCallback(..., [])` with zero deps — read mutable values from refs inside the callback instead of closing over them.
3. For visual toggles (scanner line, hint, analyzing indicator), use DOM refs + direct `.style` mutation — never React state.
4. Pattern for mutable dep in a zero-dep callback:
```tsx
const analyzeScreenRef = useRef(analyzeScreen);
useEffect(() => { analyzeScreenRef.current = analyzeScreen; }, [analyzeScreen]);
const handleCapture = useCallback((b64) => {
  analyzeScreenRef.current.mutate(...); // reads ref at call time
}, []); // zero deps
```

---
name: tldraw 5.x canvas export API
description: How to programmatically capture the tldraw canvas as an image blob in tldraw v5.x
---

In tldraw 5.x (tested with 5.1.0), the correct API for programmatic canvas capture is:

```typescript
// Get shapes from the current page
const shapes = editor.getCurrentPageShapes()

// Export as image blob
const { blob } = await editor.toImage(shapes, {
  format: 'jpeg',  // or 'png'
  quality: 0.7,
})
```

**Why:** `exportToBlob` (seen in older tldraw 2.x docs/examples) does NOT exist as a top-level export in v5. The `exportAs` function exists but triggers a file download (returns void). The `editor.toImage()` method on the Editor instance is the correct programmatic API.

**How to apply:** Use inside a child component of `<Tldraw>` with `useEditor()`. Always wrap in try/catch since it can fail if the canvas is empty or has rendering issues.

Also available:
- `editor.toImageDataUrl(shapes, opts)` → `{ url: string, height, width }`
- `editor.getSvgElement(shapes, opts)` → `{ svg: SVGSVGElement, height, width, trimPadding }`
- `editor.getSvgString(shapes, opts)` → `{ svg: string, height, width, trimPadding }`

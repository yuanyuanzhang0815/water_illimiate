"use client";

import { ChangeEvent, DragEvent, PointerEvent, useCallback, useEffect, useRef, useState } from "react";

type Tool = "rect" | "brush";
type Point = { x: number; y: number };

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

function Icon({ children }: { children: React.ReactNode }) {
  return <span className="icon" aria-hidden="true">{children}</span>;
}

function getCanvasPoint(event: PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement): Point {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width - 1, (event.clientX - bounds.left) * canvas.width / bounds.width)),
    y: Math.max(0, Math.min(canvas.height - 1, (event.clientY - bounds.top) * canvas.height / bounds.height)),
  };
}

function buildPatchFill(source: ImageData, mask: Uint8Array): ImageData {
  const { width, height, data } = source;
  const result = new ImageData(new Uint8ClampedArray(data), width, height);
  let minX = width, minY = height, maxX = 0, maxY = 0, count = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); count++;
      }
    }
  }
  if (!count) return result;

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const gap = Math.max(8, Math.round(Math.min(boxW, boxH) * 0.14));
  const candidates: Point[] = [
    { x: 0, y: -(boxH + gap) },
    { x: -(boxW + gap), y: 0 },
    { x: -(boxW + gap), y: -(boxH + gap) },
    { x: boxW + gap, y: 0 },
    { x: boxW + gap, y: -(boxH + gap) },
    { x: 0, y: boxH + gap },
  ];

  const colorAt = (x: number, y: number, channel: number) => data[(y * width + x) * 4 + channel];
  let best: Point | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const offset of candidates) {
    const sx0 = minX + offset.x, sy0 = minY + offset.y;
    const sx1 = maxX + offset.x, sy1 = maxY + offset.y;
    if (sx0 < 0 || sy0 < 0 || sx1 >= width || sy1 >= height) continue;

    let score = 0, samples = 0;
    const step = Math.max(1, Math.floor(Math.max(boxW, boxH) / 100));
    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        if (!mask[y * width + x]) continue;
        let isEdge = false;
        for (let oy = -2; oy <= 2 && !isEdge; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            const nx = x + ox, ny = y + oy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) {
              isEdge = true; break;
            }
          }
        }
        if (!isEdge) continue;
        const sx = x + offset.x, sy = y + offset.y;
        for (let c = 0; c < 3; c++) {
          const delta = colorAt(x, y, c) - colorAt(sx, sy, c);
          score += delta * delta;
        }
        samples++;
      }
    }
    if (samples && score / samples < bestScore) {
      bestScore = score / samples;
      best = offset;
    }
  }

  if (best) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (!mask[y * width + x]) continue;
        const srcIndex = ((y + best.y) * width + (x + best.x)) * 4;
        const dstIndex = (y * width + x) * 4;
        for (let c = 0; c < 4; c++) result.data[dstIndex + c] = data[srcIndex + c];
      }
    }
  } else {
    const known = new Uint8Array(width * height);
    for (let i = 0; i < known.length; i++) known[i] = mask[i] ? 0 : 1;
    let remaining = count;
    for (let pass = 0; pass < Math.max(width, height) && remaining; pass++) {
      const fills: Array<{ index: number; rgba: number[] }> = [];
      for (let y = Math.max(0, minY - 1); y <= Math.min(height - 1, maxY + 1); y++) {
        for (let x = Math.max(0, minX - 1); x <= Math.min(width - 1, maxX + 1); x++) {
          const pixel = y * width + x;
          if (known[pixel]) continue;
          const sums = [0, 0, 0, 0]; let samples = 0;
          for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
            const nx = x + ox, ny = y + oy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height || !known[ny * width + nx]) continue;
            const idx = (ny * width + nx) * 4;
            for (let c = 0; c < 4; c++) sums[c] += result.data[idx + c];
            samples++;
          }
          if (samples) fills.push({ index: pixel, rgba: sums.map(value => value / samples) });
        }
      }
      for (const fill of fills) {
        for (let c = 0; c < 4; c++) result.data[fill.index * 4 + c] = fill.rgba[c];
        known[fill.index] = 1; remaining--;
      }
      if (!fills.length) break;
    }
  }

  // Feather the outer edge so the replacement blends into the original image.
  const distance = new Uint8Array(width * height);
  let frontier: number[] = [];
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const i = y * width + x;
    if (!mask[i]) continue;
    const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
      !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width];
    if (edge) { distance[i] = 1; frontier.push(i); }
  }
  for (let depth = 2; depth <= 8 && frontier.length; depth++) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = Math.floor(i / width);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (mask[ni] && !distance[ni]) { distance[ni] = depth; next.push(ni); }
      }
    }
    frontier = next;
  }
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const alpha = distance[i] ? Math.min(1, distance[i] / 6) : 1;
    for (let c = 0; c < 3; c++) {
      result.data[i * 4 + c] = data[i * 4 + c] * (1 - alpha) + result.data[i * 4 + c] * alpha;
    }
  }
  return result;
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const originalRef = useRef<ImageData | null>(null);
  const maskRef = useRef<Uint8Array | null>(null);
  const drawingRef = useRef(false);
  const startRef = useRef<Point | null>(null);
  const lastRef = useRef<Point | null>(null);
  const maskHistoryRef = useRef<Uint8Array[]>([]);
  const [fileName, setFileName] = useState("");
  const [tool, setTool] = useState<Tool>("rect");
  const [brushSize, setBrushSize] = useState(42);
  const [hasImage, setHasImage] = useState(false);
  const [hasMask, setHasMask] = useState(false);
  const [processed, setProcessed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragActive, setDragActive] = useState(false);

  const drawOverlay = useCallback(() => {
    const maskCanvas = maskCanvasRef.current;
    const mask = maskRef.current;
    if (!maskCanvas || !mask) return;
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;
    const overlay = ctx.createImageData(maskCanvas.width, maskCanvas.height);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      overlay.data[i * 4] = 255;
      overlay.data[i * 4 + 1] = 107;
      overlay.data[i * 4 + 2] = 54;
      overlay.data[i * 4 + 3] = 112;
    }
    ctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    ctx.putImageData(overlay, 0, 0);
  }, []);

  const loadFile = useCallback((file?: File) => {
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError("请选择 JPG、PNG 或 WebP 图片"); return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("图片请控制在 25MB 以内"); return;
    }
    setError("");
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      const maxSide = 2400;
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = canvasRef.current, maskCanvas = maskCanvasRef.current;
      if (!canvas || !maskCanvas) return;
      canvas.width = maskCanvas.width = width;
      canvas.height = maskCanvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, width, height);
      originalRef.current = ctx.getImageData(0, 0, width, height);
      maskRef.current = new Uint8Array(width * height);
      maskHistoryRef.current = [];
      setFileName(file.name);
      setHasImage(true); setHasMask(false); setProcessed(false);
      drawOverlay();
      URL.revokeObjectURL(url);
    };
    image.onerror = () => { setError("无法读取这张图片"); URL.revokeObjectURL(url); };
    image.src = url;
  }, [drawOverlay]);

  useEffect(() => {
    const prevent = (event: globalThis.DragEvent) => event.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => { window.removeEventListener("dragover", prevent); window.removeEventListener("drop", prevent); };
  }, []);

  const stampBrush = (from: Point, to: Point) => {
    const canvas = canvasRef.current, mask = maskRef.current;
    if (!canvas || !mask) return;
    const radius = brushSize * canvas.width / Math.max(1, canvas.getBoundingClientRect().width) / 2;
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.35)));
    for (let s = 0; s <= steps; s++) {
      const cx = from.x + (to.x - from.x) * s / steps;
      const cy = from.y + (to.y - from.y) * s / steps;
      const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(canvas.width - 1, Math.ceil(cx + radius));
      const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(canvas.height - 1, Math.ceil(cy + radius));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) mask[y * canvas.width + x] = 1;
      }
    }
  };

  const drawRectPreview = (from: Point, to: Point) => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    drawOverlay();
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;
    const x = Math.min(from.x, to.x), y = Math.min(from.y, to.y);
    const width = Math.abs(to.x - from.x), height = Math.abs(to.y - from.y);
    ctx.fillStyle = "rgba(255, 107, 54, 0.34)";
    ctx.strokeStyle = "rgba(255, 107, 54, 0.95)";
    ctx.lineWidth = Math.max(2, maskCanvas.width / 600);
    ctx.fillRect(x, y, width, height);
    ctx.strokeRect(x, y, width, height);
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!hasImage || processed) return;
    const canvas = canvasRef.current;
    if (!canvas || !maskRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    maskHistoryRef.current.push(maskRef.current.slice());
    const point = getCanvasPoint(event, canvas);
    drawingRef.current = true; startRef.current = point; lastRef.current = point;
    if (tool === "brush") { stampBrush(point, point); drawOverlay(); setHasMask(true); }
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const point = getCanvasPoint(event, canvas);
    if (tool === "brush") {
      stampBrush(lastRef.current, point); lastRef.current = point;
      drawOverlay(); setHasMask(true);
    } else if (startRef.current) {
      drawRectPreview(startRef.current, point);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const canvas = canvasRef.current, mask = maskRef.current, start = startRef.current;
    if (!canvas || !mask || !start) return;
    const end = getCanvasPoint(event, canvas);
    if (tool === "rect") {
      const x0 = Math.floor(Math.min(start.x, end.x)), x1 = Math.ceil(Math.max(start.x, end.x));
      const y0 = Math.floor(Math.min(start.y, end.y)), y1 = Math.ceil(Math.max(start.y, end.y));
      if (x1 - x0 > 2 && y1 - y0 > 2) {
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y * canvas.width + x] = 1;
        setHasMask(true); drawOverlay();
      } else {
        maskHistoryRef.current.pop();
      }
    }
  };

  const undo = () => {
    const previous = maskHistoryRef.current.pop();
    if (!previous) return;
    maskRef.current = previous;
    setHasMask(previous.some(Boolean)); drawOverlay();
  };

  const clearMask = () => {
    if (!maskRef.current) return;
    maskHistoryRef.current.push(maskRef.current.slice());
    maskRef.current.fill(0); setHasMask(false); drawOverlay();
  };

  const repair = () => {
    const canvas = canvasRef.current, original = originalRef.current, mask = maskRef.current;
    if (!canvas || !original || !mask || !hasMask) return;
    setBusy(true);
    requestAnimationFrame(() => {
      const result = buildPatchFill(original, mask);
      canvas.getContext("2d")?.putImageData(result, 0, 0);
      maskCanvasRef.current?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      setProcessed(true); setBusy(false);
    });
  };

  const reset = () => {
    const canvas = canvasRef.current, original = originalRef.current;
    if (!canvas || !original) return;
    canvas.getContext("2d")?.putImageData(original, 0, 0);
    if (maskRef.current) maskRef.current.fill(0);
    maskHistoryRef.current = [];
    setProcessed(false); setHasMask(false); drawOverlay();
  };

  const download = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `${fileName.replace(/\.[^.]+$/, "") || "image"}-clean.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const showOriginal = (pressed: boolean) => {
    const canvas = canvasRef.current, original = originalRef.current;
    if (!processed || !canvas || !original) return;
    if (pressed) canvas.getContext("2d")?.putImageData(original, 0, 0);
    else if (maskRef.current) canvas.getContext("2d")?.putImageData(buildPatchFill(original, maskRef.current), 0, 0);
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="净图首页">
          <span className="brand-mark">净</span>
          <span>净图</span>
        </a>
        <div className="privacy-pill"><span className="status-dot" /> 图片仅在本机处理</div>
      </header>

      <section className="intro">
        <div>
          <p className="eyebrow">LOCAL IMAGE CLEANUP</p>
          <h1>圈出不需要的内容，<br /><span>让画面自然补回来。</span></h1>
        </div>
        <p className="intro-copy">上传图片后，用框选或画笔标注区域。适合清理你有权编辑的图片中的日期、标记、瑕疵与水印。</p>
      </section>

      <section className={`workspace ${hasImage ? "has-image" : ""}`}>
        <aside className="tool-panel">
          <div className="step-heading"><span>01</span><div><b>选择图片</b><small>JPG / PNG / WebP · 最大 25MB</small></div></div>
          <button className="upload-button" onClick={() => fileInputRef.current?.click()}>
            <Icon>＋</Icon>{hasImage ? "更换图片" : "上传图片"}
          </button>
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => loadFile(e.target.files?.[0])} />

          <div className="panel-rule" />
          <div className="step-heading"><span>02</span><div><b>标注区域</b><small>覆盖范围比内容稍大一点</small></div></div>
          <div className="segmented" role="group" aria-label="标注工具">
            <button className={tool === "rect" ? "active" : ""} onClick={() => setTool("rect")} disabled={!hasImage || processed}><Icon>□</Icon>框选</button>
            <button className={tool === "brush" ? "active" : ""} onClick={() => setTool("brush")} disabled={!hasImage || processed}><Icon>●</Icon>画笔</button>
          </div>
          {tool === "brush" && <label className="brush-control"><span>画笔大小 <b>{brushSize}px</b></span><input type="range" min="16" max="120" value={brushSize} onChange={e => setBrushSize(Number(e.target.value))} /></label>}
          <div className="mini-actions">
            <button onClick={undo} disabled={!hasMask || processed}>撤销</button>
            <button onClick={clearMask} disabled={!hasMask || processed}>清除标注</button>
          </div>

          <div className="panel-rule" />
          <div className="step-heading"><span>03</span><div><b>生成结果</b><small>复杂纹理可尝试缩小标注范围</small></div></div>
          {!processed ? (
            <button className="primary-button" onClick={repair} disabled={!hasMask || busy}>{busy ? "正在修复…" : "开始修复"}<Icon>→</Icon></button>
          ) : (
            <div className="result-actions">
              <button className="primary-button" onClick={download}>下载 PNG<Icon>↓</Icon></button>
              <button className="secondary-button" onClick={reset}>重新标注</button>
            </div>
          )}
        </aside>

        <div className={`canvas-stage ${dragActive ? "is-dragging" : ""}`}
          onDragEnter={(e: DragEvent) => { e.preventDefault(); setDragActive(true); }}
          onDragOver={(e: DragEvent) => e.preventDefault()}
          onDragLeave={(e: DragEvent) => { if (e.currentTarget === e.target) setDragActive(false); }}
          onDrop={(e: DragEvent) => { e.preventDefault(); setDragActive(false); loadFile(e.dataTransfer.files?.[0]); }}>
          {!hasImage && (
            <button className="drop-zone" onClick={() => fileInputRef.current?.click()}>
              <span className="drop-icon">↥</span>
              <strong>把图片拖到这里</strong>
              <small>或点击选择本地图片</small>
            </button>
          )}
          <div className={`canvas-wrap ${!hasImage ? "is-waiting" : ""}`} aria-hidden={!hasImage}>
            <canvas ref={canvasRef} />
            <canvas ref={maskCanvasRef} className={`mask-canvas tool-${tool}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
            {processed && <button className="compare-button" onPointerDown={() => showOriginal(true)} onPointerUp={() => showOriginal(false)} onPointerLeave={() => showOriginal(false)}>按住看原图</button>}
          </div>
          {dragActive && <div className="drop-overlay">松开即可载入图片</div>}
          {error && <div className="error-toast">{error}</div>}
        </div>
      </section>

      <footer>
        <p><b>小提示</b> 对于右下角标识，优先使用框选；留出 4–8 像素边缘通常更自然。</p>
        <p>请仅处理你拥有或获授权编辑的图片。</p>
      </footer>
    </main>
  );
}

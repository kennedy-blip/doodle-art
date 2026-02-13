import { useState, useRef, useEffect, useCallback } from 'react';
import { cn } from './utils/cn';
import {
  Point,
  LazyBrush,
  pointDistance,
  calculateSpeed,
  speedToPressure,
  floodFill,
  drawStar,
  drawArrow,
  drawSampleDoodle,
} from './utils/drawingUtils';

// ────────────────────────────────────────────
// Types
// ────────────────────────────────────────────

type Tool =
  | 'brush'
  | 'pencil'
  | 'marker'
  | 'eraser'
  | 'fill'
  | 'line'
  | 'rect'
  | 'circle'
  | 'triangle'
  | 'arrow'
  | 'star';

interface SavedDrawing {
  id: string;
  name: string;
  dataUrl: string;
  timestamp: number;
}

// ────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────

const COLORS = [
  '#000000', '#374151', '#6b7280', '#9ca3af',
  '#ef4444', '#f97316', '#eab308', '#84cc16',
  '#22c55e', '#06b6d4', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e',
  '#ffffff', '#78350f', '#064e3b', '#1e3a5f',
];

const TOOLS: { id: Tool; label: string; icon: string; group: 'draw' | 'shape' }[] = [
  { id: 'brush', label: 'Brush', icon: '🖌️', group: 'draw' },
  { id: 'pencil', label: 'Pencil', icon: '✏️', group: 'draw' },
  { id: 'marker', label: 'Marker', icon: '🖊️', group: 'draw' },
  { id: 'eraser', label: 'Eraser', icon: '🧹', group: 'draw' },
  { id: 'fill', label: 'Fill', icon: '🪣', group: 'draw' },
  { id: 'line', label: 'Line', icon: '⟋', group: 'shape' },
  { id: 'rect', label: 'Rectangle', icon: '▭', group: 'shape' },
  { id: 'circle', label: 'Circle', icon: '◯', group: 'shape' },
  { id: 'triangle', label: 'Triangle', icon: '△', group: 'shape' },
  { id: 'arrow', label: 'Arrow', icon: '➤', group: 'shape' },
  { id: 'star', label: 'Star', icon: '☆', group: 'shape' },
];

const MAX_HISTORY = 50;
const STORAGE_KEY = 'doodle-studio-saves';
const isShapeTool = (t: Tool) =>
  ['line', 'rect', 'circle', 'triangle', 'arrow', 'star'].includes(t);
const isFreehandTool = (t: Tool) =>
  ['brush', 'pencil', 'marker', 'eraser'].includes(t);

// ────────────────────────────────────────────
// App
// ────────────────────────────────────────────

export function App() {
  // ── Tool State ──
  const [tool, setTool] = useState<Tool>('brush');
  const [color, setColor] = useState('#374151');
  const [customColor, setCustomColor] = useState('#374151');
  const [brushSize, setBrushSize] = useState(5);
  const [opacity, setOpacity] = useState(100);
  const [fillShapes, setFillShapes] = useState(false);

  // ── Smoothing State ──
  const [smoothEnabled, setSmoothEnabled] = useState(true);
  const [smoothRadius, setSmoothRadius] = useState(12);
  const [pressureEnabled, setPressureEnabled] = useState(true);

  // ── UI State ──
  const [showGrid, setShowGrid] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [showLoadModal, setShowLoadModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [savedDrawings, setSavedDrawings] = useState<SavedDrawing[]>([]);
  const [saveName, setSaveName] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  // ── Canvas Refs ──
  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // ── Drawing State Refs ──
  const isDrawingRef = useRef(false);
  const startPointRef = useRef<Point | null>(null);
  const lastPointRef = useRef<Point | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef(-1);
  const lazyBrushRef = useRef(new LazyBrush(12, true));
  const canvasBeforeShapeRef = useRef<ImageData | null>(null);
  const cursorPosRef = useRef<Point | null>(null);
  const animFrameRef = useRef(0);

  // ── Toast Helper ──
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2200);
  }, []);

  // ── Update Undo/Redo State ──
  const updateHistoryState = useCallback(() => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  }, []);

  // ── Save to History ──
  const saveToHistory = useCallback(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    // Truncate future states if we're in the middle of history
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1);
    historyRef.current.push(imageData);
    historyIndexRef.current = historyRef.current.length - 1;

    // Limit history size
    if (historyRef.current.length > MAX_HISTORY) {
      historyRef.current.shift();
      historyIndexRef.current--;
    }
    updateHistoryState();
  }, [updateHistoryState]);

  // ── Undo ──
  const undo = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    historyIndexRef.current--;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    updateHistoryState();
  }, [updateHistoryState]);

  // ── Redo ──
  const redo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    historyIndexRef.current++;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    updateHistoryState();
  }, [updateHistoryState]);

  // ── Clear Canvas ──
  const clearCanvas = useCallback(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    saveToHistory();
    showToast('Canvas cleared');
  }, [saveToHistory, showToast]);

  // ── Get Canvas Point ──
  const getCanvasPoint = useCallback(
    (e: React.PointerEvent | PointerEvent): Point => {
      const canvas = mainCanvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
        pressure: e.pressure > 0 ? e.pressure : 0.5,
        timestamp: Date.now(),
      };
    },
    []
  );

  // ── Get Drawing Style for Tool ──
  const getToolStyle = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      switch (tool) {
        case 'brush':
          ctx.strokeStyle = color;
          ctx.lineWidth = brushSize;
          ctx.globalAlpha = opacity / 100;
          ctx.globalCompositeOperation = 'source-over';
          break;
        case 'pencil':
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1, brushSize * 0.5);
          ctx.globalAlpha = opacity / 100;
          ctx.globalCompositeOperation = 'source-over';
          break;
        case 'marker':
          ctx.strokeStyle = color;
          ctx.lineWidth = brushSize * 3;
          ctx.globalAlpha = Math.min(opacity / 100, 0.35);
          ctx.lineCap = 'square';
          ctx.globalCompositeOperation = 'source-over';
          break;
        case 'eraser':
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = brushSize * 2;
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
          break;
        default:
          ctx.strokeStyle = color;
          ctx.lineWidth = brushSize;
          ctx.globalAlpha = opacity / 100;
          ctx.globalCompositeOperation = 'source-over';
      }
    },
    [tool, color, brushSize, opacity]
  );

  // ── Draw Shape on Context ──
  const drawShapeOnCtx = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      start: Point,
      end: Point,
      shapeTool: Tool,
      doFill: boolean
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = opacity / 100;

      const x1 = Math.min(start.x, end.x);
      const y1 = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x);
      const h = Math.abs(end.y - start.y);

      switch (shapeTool) {
        case 'line':
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          break;

        case 'rect':
          if (doFill) {
            ctx.fillStyle = color;
            ctx.fillRect(x1, y1, w, h);
          }
          ctx.strokeRect(x1, y1, w, h);
          break;

        case 'circle': {
          const rx = w / 2;
          const ry = h / 2;
          ctx.beginPath();
          ctx.ellipse(x1 + rx, y1 + ry, rx, ry, 0, 0, Math.PI * 2);
          if (doFill) {
            ctx.fillStyle = color;
            ctx.fill();
          }
          ctx.stroke();
          break;
        }

        case 'triangle':
          ctx.beginPath();
          ctx.moveTo(x1 + w / 2, y1);
          ctx.lineTo(x1 + w, y1 + h);
          ctx.lineTo(x1, y1 + h);
          ctx.closePath();
          if (doFill) {
            ctx.fillStyle = color;
            ctx.fill();
          }
          ctx.stroke();
          break;

        case 'arrow':
          ctx.fillStyle = color;
          drawArrow(ctx, start.x, start.y, end.x, end.y, Math.max(12, brushSize * 3));
          break;

        case 'star': {
          const outerR = Math.max(w, h) / 2;
          const innerR = outerR * 0.4;
          drawStar(ctx, x1 + w / 2, y1 + h / 2, outerR, innerR);
          if (doFill) {
            ctx.fillStyle = color;
            ctx.fill();
          }
          ctx.stroke();
          break;
        }
      }
      ctx.globalAlpha = 1;
    },
    [color, brushSize, opacity]
  );

  // ── Draw Grid Overlay on Preview Canvas ──
  const drawGridOverlay = useCallback(
    (ctx: CanvasRenderingContext2D, w: number, h: number) => {
      if (!showGrid) return;
      const gridSize = 25;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 0.5;
      for (let x = 0; x <= w; x += gridSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.restore();
    },
    [showGrid]
  );

  // ── Draw Cursor Indicator on Preview Canvas ──
  const drawCursor = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      const pos = cursorPosRef.current;
      if (!pos) return;

      ctx.save();
      let radius = brushSize / 2;
      if (tool === 'marker') radius = (brushSize * 3) / 2;
      if (tool === 'eraser') radius = brushSize;
      if (tool === 'fill' || isShapeTool(tool)) radius = 4;

      // Outer ring
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, Math.max(radius, 2), 0, Math.PI * 2);
      ctx.stroke();

      // Inner ring
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, Math.max(radius, 2) + 1, 0, Math.PI * 2);
      ctx.stroke();

      // Crosshair for precision tools
      if (tool === 'fill' || isShapeTool(tool)) {
        ctx.strokeStyle = 'rgba(99,102,241,0.7)';
        ctx.lineWidth = 1;
        const ch = 8;
        ctx.beginPath();
        ctx.moveTo(pos.x - ch, pos.y);
        ctx.lineTo(pos.x + ch, pos.y);
        ctx.moveTo(pos.x, pos.y - ch);
        ctx.lineTo(pos.x, pos.y + ch);
        ctx.stroke();
      }

      ctx.restore();
    },
    [tool, brushSize]
  );

  // ── Refresh Preview Canvas ──
  const refreshPreview = useCallback(() => {
    const preview = previewCanvasRef.current;
    if (!preview) return;
    const ctx = preview.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, preview.width, preview.height);
    drawGridOverlay(ctx, preview.width, preview.height);
    drawCursor(ctx);
  }, [drawGridOverlay, drawCursor]);

  // ── Pointer Down ──
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const pt = getCanvasPoint(e);
      cursorPosRef.current = pt;

      // Fill tool - immediate action
      if (tool === 'fill') {
        floodFill(ctx, Math.round(pt.x), Math.round(pt.y), color);
        saveToHistory();
        showToast('Area filled');
        return;
      }

      isDrawingRef.current = true;
      startPointRef.current = pt;
      lastPointRef.current = pt;

      // Initialize lazy brush
      const lb = lazyBrushRef.current;
      lb.radius = smoothEnabled ? smoothRadius : 0;
      lb.enabled = smoothEnabled && tool !== 'pencil';
      lb.reset(pt);

      if (isFreehandTool(tool)) {
        getToolStyle(ctx);
        // Draw initial dot
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, ctx.lineWidth / 2 * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isShapeTool(tool)) {
        // Save canvas state for preview restoration
        canvasBeforeShapeRef.current = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height
        );
      }

      // Set pointer capture for reliable tracking
      (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    },
    [tool, color, smoothEnabled, smoothRadius, getCanvasPoint, getToolStyle, saveToHistory, showToast]
  );

  // ── Pointer Move ──
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const canvas = mainCanvasRef.current;
      const preview = previewCanvasRef.current;
      if (!canvas || !preview) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rawPt = getCanvasPoint(e);
      cursorPosRef.current = rawPt;

      // Update preview (cursor, grid) via requestAnimationFrame
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = requestAnimationFrame(() => {
        const pCtx = preview.getContext('2d');
        if (!pCtx) return;
        pCtx.clearRect(0, 0, preview.width, preview.height);
        drawGridOverlay(pCtx, preview.width, preview.height);

        // Shape preview
        if (isDrawingRef.current && isShapeTool(tool) && startPointRef.current) {
          drawShapeOnCtx(pCtx, startPointRef.current, rawPt, tool, fillShapes);
        }

        // Stabilizer visualization during drawing
        if (
          isDrawingRef.current &&
          isFreehandTool(tool) &&
          smoothEnabled &&
          tool !== 'pencil'
        ) {
          const brushPos = lazyBrushRef.current.position;
          // Ghost line from brush to cursor
          pCtx.save();
          pCtx.strokeStyle = 'rgba(99,102,241,0.25)';
          pCtx.lineWidth = 1;
          pCtx.setLineDash([3, 3]);
          pCtx.beginPath();
          pCtx.moveTo(brushPos.x, brushPos.y);
          pCtx.lineTo(rawPt.x, rawPt.y);
          pCtx.stroke();
          pCtx.setLineDash([]);
          // Smoothing radius circle
          pCtx.strokeStyle = 'rgba(99,102,241,0.12)';
          pCtx.beginPath();
          pCtx.arc(rawPt.x, rawPt.y, smoothRadius, 0, Math.PI * 2);
          pCtx.stroke();
          pCtx.restore();
        }

        drawCursor(pCtx);
      });

      if (!isDrawingRef.current) return;

      // ── Freehand Drawing ──
      if (isFreehandTool(tool)) {
        const lb = lazyBrushRef.current;
        const smoothPt = lb.update(rawPt);

        // Only draw if brush has actually moved
        if (
          lastPointRef.current &&
          pointDistance(smoothPt, lastPointRef.current) < 0.5
        ) {
          return;
        }

        getToolStyle(ctx);

        // Pressure-based width variation
        if (pressureEnabled && tool === 'brush' && lastPointRef.current) {
          const speed = calculateSpeed(lastPointRef.current, {
            ...smoothPt,
            timestamp: Date.now(),
          });
          const pressure = speedToPressure(speed);

          // Use actual pen pressure if available
          const actualPressure = e.pressure > 0 && e.pressure < 1 ? e.pressure : pressure;
          ctx.lineWidth = brushSize * (0.4 + 0.6 * actualPressure);
        }

        // Draw smooth line segment using quadratic curves
        if (lastPointRef.current) {
          const mid = {
            x: (lastPointRef.current.x + smoothPt.x) / 2,
            y: (lastPointRef.current.y + smoothPt.y) / 2,
          };
          ctx.beginPath();
          ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
          ctx.quadraticCurveTo(
            lastPointRef.current.x,
            lastPointRef.current.y,
            mid.x,
            mid.y
          );
          ctx.stroke();
        }

        lastPointRef.current = { ...smoothPt, timestamp: Date.now() };
      }
    },
    [
      tool,
      smoothEnabled,
      smoothRadius,
      pressureEnabled,
      brushSize,
      fillShapes,
      getCanvasPoint,
      getToolStyle,
      drawGridOverlay,
      drawCursor,
      drawShapeOnCtx,
    ]
  );

  // ── Pointer Up ──
  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      if (!isDrawingRef.current) return;
      isDrawingRef.current = false;

      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Finalize shape drawing
      if (isShapeTool(tool) && startPointRef.current) {
        const endPt = getCanvasPoint(e);

        // Restore canvas before shape (remove preview remnant)
        if (canvasBeforeShapeRef.current) {
          ctx.putImageData(canvasBeforeShapeRef.current, 0, 0);
          canvasBeforeShapeRef.current = null;
        }

        // Draw final shape on main canvas
        drawShapeOnCtx(ctx, startPointRef.current, endPt, tool, fillShapes);
      }

      // Reset drawing state
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      startPointRef.current = null;
      lastPointRef.current = null;

      saveToHistory();

      // Clear preview
      const preview = previewCanvasRef.current;
      if (preview) {
        const pCtx = preview.getContext('2d');
        if (pCtx) {
          pCtx.clearRect(0, 0, preview.width, preview.height);
          drawGridOverlay(pCtx, preview.width, preview.height);
          drawCursor(pCtx);
        }
      }
    },
    [tool, fillShapes, getCanvasPoint, drawShapeOnCtx, saveToHistory, drawGridOverlay, drawCursor]
  );

  // ── Pointer Leave ──
  const handlePointerLeave = useCallback(() => {
    cursorPosRef.current = null;
    const preview = previewCanvasRef.current;
    if (preview) {
      const pCtx = preview.getContext('2d');
      if (pCtx) {
        pCtx.clearRect(0, 0, preview.width, preview.height);
        drawGridOverlay(pCtx, preview.width, preview.height);
      }
    }
  }, [drawGridOverlay]);

  // ── Save Drawing ──
  const saveDrawing = useCallback(
    (name: string) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const dataUrl = canvas.toDataURL('image/png');
      const drawing: SavedDrawing = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2),
        name: name || `Drawing ${savedDrawings.length + 1}`,
        dataUrl,
        timestamp: Date.now(),
      };
      const updated = [...savedDrawings, drawing];
      setSavedDrawings(updated);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        showToast('Storage full! Delete old drawings.');
        return;
      }
      setShowSaveModal(false);
      setSaveName('');
      showToast(`"${drawing.name}" saved!`);
    },
    [savedDrawings, showToast]
  );

  // ── Load Drawing ──
  const loadDrawing = useCallback(
    (drawing: SavedDrawing) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        saveToHistory();
        setShowLoadModal(false);
        showToast(`"${drawing.name}" loaded!`);
      };
      img.src = drawing.dataUrl;
    },
    [saveToHistory, showToast]
  );

  // ── Delete Drawing ──
  const deleteDrawing = useCallback(
    (id: string) => {
      const updated = savedDrawings.filter((d) => d.id !== id);
      setSavedDrawings(updated);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      showToast('Drawing deleted');
    },
    [savedDrawings, showToast]
  );

  // ── Export as PNG ──
  const exportPNG = useCallback(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = 'doodle-studio.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Image downloaded!');
  }, [showToast]);

  // ── Initialize Canvas ──
  useEffect(() => {
    const container = containerRef.current;
    const main = mainCanvasRef.current;
    const preview = previewCanvasRef.current;
    if (!container || !main || !preview) return;

    const w = container.clientWidth;
    const h = container.clientHeight;

    main.width = w;
    main.height = h;
    preview.width = w;
    preview.height = h;

    const ctx = main.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Draw sample doodle
    drawSampleDoodle(ctx, w, h);

    // Save initial state
    saveToHistory();

    // Load saved drawings from localStorage
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        setSavedDrawings(JSON.parse(stored));
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Handle Window Resize ──
  useEffect(() => {
    const handleResize = () => {
      const container = containerRef.current;
      const main = mainCanvasRef.current;
      const preview = previewCanvasRef.current;
      if (!container || !main || !preview) return;

      const ctx = main.getContext('2d')!;

      // Save current content
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = main.width;
      tempCanvas.height = main.height;
      tempCanvas.getContext('2d')!.drawImage(main, 0, 0);

      const w = container.clientWidth;
      const h = container.clientHeight;
      main.width = w;
      main.height = h;
      preview.width = w;
      preview.height = h;

      // Restore content
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(tempCanvas, 0, 0);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // ── Update Grid When Toggle Changes ──
  useEffect(() => {
    refreshPreview();
  }, [showGrid, refreshPreview]);

  // ── Update LazyBrush Settings ──
  useEffect(() => {
    lazyBrushRef.current.radius = smoothEnabled ? smoothRadius : 0;
    lazyBrushRef.current.enabled = smoothEnabled;
  }, [smoothEnabled, smoothRadius]);

  // ── Keyboard Shortcuts ──
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showSaveModal || showLoadModal) return;
      const ctrl = e.ctrlKey || e.metaKey;

      if (ctrl && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (ctrl && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (ctrl && e.key === 's') {
        e.preventDefault();
        setShowSaveModal(true);
      } else if (e.key === 'b') setTool('brush');
      else if (e.key === 'p') setTool('pencil');
      else if (e.key === 'm') setTool('marker');
      else if (e.key === 'e') setTool('eraser');
      else if (e.key === 'f') setTool('fill');
      else if (e.key === 'g') setShowGrid((v) => !v);
      else if (e.key === '[') setBrushSize((s) => Math.max(1, s - 1));
      else if (e.key === ']') setBrushSize((s) => Math.min(80, s + 1));
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo, showSaveModal, showLoadModal]);

  // ── Sync custom color ──
  useEffect(() => {
    setCustomColor(color);
  }, [color]);

  // ──────────────────────────────────
  // RENDER
  // ──────────────────────────────────

  const drawTools = TOOLS.filter((t) => t.group === 'draw');
  const shapeTools = TOOLS.filter((t) => t.group === 'shape');

  return (
    <div className="h-dvh flex flex-col bg-gradient-to-br from-slate-100 to-slate-200 overflow-hidden select-none">
      {/* ─── Header Bar ─── */}
      <header className="bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm z-20 shrink-0">
        <div className="flex items-center justify-between px-2 sm:px-4 h-12 sm:h-14">
          {/* Logo */}
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white text-sm shadow-md">
              🎨
            </div>
            <h1 className="text-base sm:text-lg font-bold bg-gradient-to-r from-indigo-600 to-purple-600 bg-clip-text text-transparent hidden xs:block">
              Doodle Studio
            </h1>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            <ActionBtn
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              label="↩"
            />
            <ActionBtn
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              label="↪"
            />
            <div className="w-px h-6 bg-slate-200 mx-0.5 hidden sm:block" />
            <ActionBtn onClick={clearCanvas} title="Clear" label="🗑️" />
            <ActionBtn
              onClick={() => setShowGrid((v) => !v)}
              title="Toggle Grid (G)"
              label="⊞"
              active={showGrid}
            />
            <ActionBtn
              onClick={() => setShowSettings((v) => !v)}
              title="Settings"
              label="⚙️"
              active={showSettings}
            />
            <div className="w-px h-6 bg-slate-200 mx-0.5 hidden sm:block" />
            <ActionBtn
              onClick={() => {
                setSaveName('');
                setShowSaveModal(true);
              }}
              title="Save (Ctrl+S)"
              label="💾"
            />
            <ActionBtn
              onClick={() => setShowLoadModal(true)}
              title="Load"
              label="📂"
            />
            <ActionBtn onClick={exportPNG} title="Export PNG" label="⬇️" />
          </div>
        </div>
      </header>

      {/* ─── Toolbar ─── */}
      <div className="bg-white/80 backdrop-blur-md border-b border-slate-200 z-10 shrink-0">
        {/* Tool Row */}
        <div className="flex items-center gap-1 px-2 sm:px-4 py-1.5 overflow-x-auto scrollbar-hide">
          {/* Drawing Tools */}
          <div className="flex items-center gap-0.5 shrink-0">
            {drawTools.map((t) => (
              <ToolBtn
                key={t.id}
                icon={t.icon}
                label={t.label}
                active={tool === t.id}
                onClick={() => setTool(t.id)}
              />
            ))}
          </div>

          <div className="w-px h-7 bg-slate-200 mx-1 shrink-0" />

          {/* Shape Tools */}
          <div className="flex items-center gap-0.5 shrink-0">
            {shapeTools.map((t) => (
              <ToolBtn
                key={t.id}
                icon={t.icon}
                label={t.label}
                active={tool === t.id}
                onClick={() => setTool(t.id)}
              />
            ))}
          </div>

          <div className="w-px h-7 bg-slate-200 mx-1 shrink-0 hidden sm:block" />

          {/* Fill shapes toggle (only for shape tools) */}
          {isShapeTool(tool) && (
            <button
              onClick={() => setFillShapes((v) => !v)}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium shrink-0 transition-colors',
                fillShapes
                  ? 'bg-indigo-100 text-indigo-700'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              )}
            >
              {fillShapes ? '■' : '□'} Fill
            </button>
          )}

          {/* Mobile expand */}
          <button
            onClick={() => setMobileToolsOpen((v) => !v)}
            className="ml-auto sm:hidden shrink-0 p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
          >
            {mobileToolsOpen ? '▲' : '▼'}
          </button>
        </div>

        {/* Options Row */}
        <div
          className={cn(
            'flex flex-wrap items-center gap-2 sm:gap-3 px-2 sm:px-4 pb-2 transition-all',
            mobileToolsOpen ? 'max-h-40 opacity-100' : 'max-h-0 opacity-0 overflow-hidden sm:max-h-40 sm:opacity-100'
          )}
        >
          {/* Colors */}
          <div className="flex items-center gap-1 flex-wrap">
            {COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className={cn(
                  'w-6 h-6 sm:w-7 sm:h-7 rounded-full border-2 transition-all hover:scale-110',
                  color === c
                    ? 'border-indigo-500 ring-2 ring-indigo-200 scale-110'
                    : 'border-slate-300'
                )}
                style={{ backgroundColor: c }}
                title={c}
              />
            ))}
            <input
              type="color"
              value={customColor}
              onChange={(e) => {
                setCustomColor(e.target.value);
                setColor(e.target.value);
              }}
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-full cursor-pointer border-2 border-slate-300"
              title="Custom color"
            />
          </div>

          <div className="w-px h-6 bg-slate-200 hidden sm:block" />

          {/* Brush Size */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] sm:text-xs text-slate-500 font-medium">Size</span>
            <input
              type="range"
              min={1}
              max={80}
              value={brushSize}
              onChange={(e) => setBrushSize(+e.target.value)}
              className="w-16 sm:w-24 accent-indigo-500"
            />
            <span className="text-[10px] sm:text-xs text-slate-700 font-mono w-5 text-right">
              {brushSize}
            </span>
          </div>

          {/* Opacity */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] sm:text-xs text-slate-500 font-medium">Opacity</span>
            <input
              type="range"
              min={5}
              max={100}
              value={opacity}
              onChange={(e) => setOpacity(+e.target.value)}
              className="w-16 sm:w-20 accent-indigo-500"
            />
            <span className="text-[10px] sm:text-xs text-slate-700 font-mono w-7 text-right">
              {opacity}%
            </span>
          </div>
        </div>
      </div>

      {/* ─── Settings Panel (Slide-down) ─── */}
      <div
        className={cn(
          'bg-white/95 backdrop-blur-md border-b border-slate-200 overflow-hidden transition-all duration-300 z-10 shrink-0',
          showSettings ? 'max-h-48 py-3' : 'max-h-0 py-0'
        )}
      >
        <div className="px-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-700">
            🧠 Smart Drawing Settings
          </h3>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {/* Stabilizer */}
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600">Stabilizer</label>
              <ToggleSwitch
                on={smoothEnabled}
                onChange={setSmoothEnabled}
              />
            </div>
            {smoothEnabled && (
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500">Strength</span>
                <input
                  type="range"
                  min={2}
                  max={40}
                  value={smoothRadius}
                  onChange={(e) => setSmoothRadius(+e.target.value)}
                  className="w-24 accent-indigo-500"
                />
                <span className="text-xs text-slate-700 font-mono w-4">
                  {smoothRadius}
                </span>
              </div>
            )}
            {/* Pressure */}
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600">
                Pressure Simulation
              </label>
              <ToggleSwitch
                on={pressureEnabled}
                onChange={setPressureEnabled}
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            The stabilizer smooths your strokes using a lazy-brush algorithm — the brush follows your cursor with a slight delay, filtering out jitter. Pressure simulation varies stroke width based on drawing speed.
          </p>
        </div>
      </div>

      {/* ─── Canvas Area ─── */}
      <div ref={containerRef} className="flex-1 relative overflow-hidden">
        <canvas
          ref={mainCanvasRef}
          className="absolute inset-0 w-full h-full"
          style={{ touchAction: 'none' }}
        />
        <canvas
          ref={previewCanvasRef}
          className="absolute inset-0 w-full h-full"
          style={{ touchAction: 'none', cursor: 'none' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
        />

        {/* ─── Smoothing Indicator Badge ─── */}
        <div className="absolute bottom-3 left-3 flex items-center gap-2 pointer-events-none">
          {smoothEnabled && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white/80 backdrop-blur text-[10px] text-indigo-600 rounded-full border border-indigo-100 shadow-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
              Stabilizer ON ({smoothRadius})
            </span>
          )}
          {pressureEnabled && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white/80 backdrop-blur text-[10px] text-emerald-600 rounded-full border border-emerald-100 shadow-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Pressure
            </span>
          )}
        </div>

        {/* Current tool indicator */}
        <div className="absolute bottom-3 right-3 pointer-events-none">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white/80 backdrop-blur text-xs text-slate-600 rounded-full border border-slate-200 shadow-sm">
            {TOOLS.find((t) => t.id === tool)?.icon}{' '}
            {TOOLS.find((t) => t.id === tool)?.label}
          </span>
        </div>
      </div>

      {/* ─── Save Modal ─── */}
      {showSaveModal && (
        <Modal onClose={() => setShowSaveModal(false)} title="💾 Save Drawing">
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Drawing Name
              </label>
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="My awesome doodle..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none text-sm"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && saveDrawing(saveName)}
              />
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setShowSaveModal(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => saveDrawing(saveName)}
                className="px-4 py-2 text-sm text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm transition-colors"
              >
                Save
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ─── Load Modal ─── */}
      {showLoadModal && (
        <Modal
          onClose={() => setShowLoadModal(false)}
          title="📂 Your Saved Drawings"
        >
          {savedDrawings.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No saved drawings yet. Create something amazing! ✨
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[60vh] overflow-y-auto p-1">
              {savedDrawings
                .slice()
                .reverse()
                .map((d) => (
                  <div
                    key={d.id}
                    className="group relative rounded-xl border border-slate-200 overflow-hidden hover:border-indigo-300 hover:shadow-lg transition-all"
                  >
                    <img
                      src={d.dataUrl}
                      alt={d.name}
                      className="w-full aspect-[4/3] object-cover bg-white cursor-pointer"
                      onClick={() => loadDrawing(d)}
                    />
                    <div className="p-2">
                      <p className="text-xs font-medium text-slate-700 truncate">
                        {d.name}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {new Date(d.timestamp).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteDrawing(d.id);
                      }}
                      className="absolute top-1 right-1 w-6 h-6 bg-red-500 text-white rounded-full text-xs opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-600 flex items-center justify-center"
                    >
                      ×
                    </button>
                  </div>
                ))}
            </div>
          )}
        </Modal>
      )}

      {/* ─── Toast ─── */}
      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-in">
          <div className="px-4 py-2 bg-slate-800 text-white text-sm rounded-xl shadow-xl">
            {toastMsg}
          </div>
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────
// Sub-components
// ────────────────────────────────────────────

function ActionBtn({
  onClick,
  disabled,
  title,
  label,
  active,
}: {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  label: string;
  active?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg text-sm transition-all',
        disabled
          ? 'text-slate-300 cursor-not-allowed'
          : active
          ? 'bg-indigo-100 text-indigo-700 shadow-sm'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800 active:bg-slate-200'
      )}
    >
      {label}
    </button>
  );
}

function ToolBtn({
  icon,
  label,
  active,
  onClick,
}: {
  icon: string;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      className={cn(
        'flex items-center gap-1 px-2 py-1.5 sm:px-2.5 sm:py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap',
        active
          ? 'bg-indigo-100 text-indigo-700 shadow-sm ring-1 ring-indigo-200'
          : 'text-slate-600 hover:bg-slate-100 active:bg-slate-200'
      )}
    >
      <span className="text-sm sm:text-base">{icon}</span>
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

function ToggleSwitch({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!on)}
      className={cn(
        'relative w-9 h-5 rounded-full transition-colors duration-200',
        on ? 'bg-indigo-500' : 'bg-slate-300'
      )}
    >
      <div
        className={cn(
          'absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200',
          on && 'translate-x-4'
        )}
      />
    </button>
  );
}

function Modal({
  onClose,
  title,
  children,
}: {
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] overflow-hidden animate-scale-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            ✕
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

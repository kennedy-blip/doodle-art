export interface Point {
  x: number;
  y: number;
  pressure?: number;
  timestamp?: number;
}

// Lazy Brush stabilizer - creates smooth, jitter-free drawing
// The brush position "chases" the cursor with a lag, filtering out noise
export class LazyBrush {
  private brushPos: Point = { x: 0, y: 0 };
  private _radius: number;
  private _enabled: boolean;

  constructor(radius: number = 15, enabled: boolean = true) {
    this._radius = radius;
    this._enabled = enabled;
  }

  get radius() { return this._radius; }
  set radius(r: number) { this._radius = r; }
  get enabled() { return this._enabled; }
  set enabled(e: boolean) { this._enabled = e; }
  get position() { return { ...this.brushPos }; }

  update(cursor: Point): Point {
    if (!this._enabled || this._radius <= 1) {
      this.brushPos = { ...cursor };
      return { ...cursor };
    }

    const dist = pointDistance(this.brushPos, cursor);
    if (dist <= this._radius) {
      return { ...this.brushPos, pressure: cursor.pressure, timestamp: cursor.timestamp };
    }

    const angle = Math.atan2(cursor.y - this.brushPos.y, cursor.x - this.brushPos.x);
    this.brushPos = {
      x: cursor.x - Math.cos(angle) * this._radius,
      y: cursor.y - Math.sin(angle) * this._radius,
    };
    return { ...this.brushPos, pressure: cursor.pressure, timestamp: cursor.timestamp };
  }

  reset(pos: Point) {
    this.brushPos = { x: pos.x, y: pos.y };
  }

  hasMoved(cursor: Point): boolean {
    return pointDistance(this.brushPos, cursor) > this._radius;
  }
}

export function pointDistance(p1: Point, p2: Point): number {
  return Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
}

export function calculateSpeed(p1: Point, p2: Point): number {
  const dist = pointDistance(p1, p2);
  const dt = Math.max(1, (p2.timestamp || 0) - (p1.timestamp || 0));
  return dist / dt;
}

// Slower drawing = higher pressure = thicker stroke (like a real pen)
export function speedToPressure(speed: number): number {
  const normalized = Math.min(speed / 1.5, 1);
  return 1.0 - normalized * 0.55;
}

// Quadratic bezier smoothing for drawing segments
export function getQuadraticPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

// Scanline flood fill - efficient for large areas
export function floodFill(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  fillColorHex: string
): void {
  const canvas = ctx.canvas;
  const w = canvas.width;
  const h = canvas.height;
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const sx = Math.round(startX);
  const sy = Math.round(startY);
  if (sx < 0 || sx >= w || sy < 0 || sy >= h) return;

  const targetIdx = (sy * w + sx) * 4;
  const tR = data[targetIdx];
  const tG = data[targetIdx + 1];
  const tB = data[targetIdx + 2];
  const tA = data[targetIdx + 3];

  const fill = hexToRgb(fillColorHex);
  const fR = fill[0], fG = fill[1], fB = fill[2];

  const tolerance = 32;
  if (
    Math.abs(tR - fR) < tolerance &&
    Math.abs(tG - fG) < tolerance &&
    Math.abs(tB - fB) < tolerance &&
    tA > 200
  ) {
    return;
  }

  const matchesTarget = (idx: number): boolean => {
    return (
      Math.abs(data[idx] - tR) <= tolerance &&
      Math.abs(data[idx + 1] - tG) <= tolerance &&
      Math.abs(data[idx + 2] - tB) <= tolerance &&
      Math.abs(data[idx + 3] - tA) <= tolerance
    );
  };

  const setPixel = (idx: number) => {
    data[idx] = fR;
    data[idx + 1] = fG;
    data[idx + 2] = fB;
    data[idx + 3] = 255;
  };

  const stack: [number, number][] = [[sx, sy]];

  while (stack.length > 0) {
    const popped = stack.pop()!;
    let px = popped[0];
    const py = popped[1];
    let idx = (py * w + px) * 4;

    if (!matchesTarget(idx)) continue;

    let lx = px;
    while (lx > 0 && matchesTarget((py * w + (lx - 1)) * 4)) {
      lx--;
    }

    let spanAbove = false;
    let spanBelow = false;
    px = lx;

    while (px < w) {
      idx = (py * w + px) * 4;
      if (!matchesTarget(idx)) break;

      setPixel(idx);

      if (py > 0) {
        const aboveIdx = ((py - 1) * w + px) * 4;
        if (matchesTarget(aboveIdx)) {
          if (!spanAbove) {
            stack.push([px, py - 1]);
            spanAbove = true;
          }
        } else {
          spanAbove = false;
        }
      }

      if (py < h - 1) {
        const belowIdx = ((py + 1) * w + px) * 4;
        if (matchesTarget(belowIdx)) {
          if (!spanBelow) {
            stack.push([px, py + 1]);
            spanBelow = true;
          }
        } else {
          spanBelow = false;
        }
      }

      px++;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

function hexToRgb(hex: string): [number, number, number] {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (result) {
    return [
      parseInt(result[1], 16),
      parseInt(result[2], 16),
      parseInt(result[3], 16),
    ];
  }
  return [0, 0, 0];
}

export function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  numPoints: number = 5
) {
  ctx.beginPath();
  for (let i = 0; i < numPoints * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / numPoints) * i - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawArrow(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  headLen: number = 18
) {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLen * Math.cos(angle - Math.PI / 6),
    toY - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    toX - headLen * Math.cos(angle + Math.PI / 6),
    toY - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

export function drawSampleDoodle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
) {
  const s = Math.min(w, h) / 600;
  const cx = w / 2;
  const cy = h / 2;

  // Sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.65);
  skyGrad.addColorStop(0, '#dbeafe');
  skyGrad.addColorStop(1, '#f0f9ff');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Sun
  ctx.save();
  ctx.fillStyle = '#fbbf24';
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.5 * s;
  ctx.beginPath();
  ctx.arc(cx + 165 * s, cy - 145 * s, 35 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 4) * i;
    ctx.beginPath();
    ctx.moveTo(
      cx + 165 * s + Math.cos(a) * 44 * s,
      cy - 145 * s + Math.sin(a) * 44 * s
    );
    ctx.lineTo(
      cx + 165 * s + Math.cos(a) * 60 * s,
      cy - 145 * s + Math.sin(a) * 60 * s
    );
    ctx.stroke();
  }
  ctx.restore();

  // Clouds
  const drawCloud = (x: number, y: number, sc: number) => {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(148,163,184,0.15)';
    ctx.shadowBlur = 8 * sc;
    ctx.beginPath();
    ctx.arc(x, y, 22 * sc, 0, Math.PI * 2);
    ctx.arc(x + 20 * sc, y - 10 * sc, 17 * sc, 0, Math.PI * 2);
    ctx.arc(x + 35 * sc, y - 3 * sc, 20 * sc, 0, Math.PI * 2);
    ctx.arc(x + 16 * sc, y + 7 * sc, 14 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1 * sc;
    ctx.stroke();
    ctx.restore();
  };
  drawCloud(cx - 185 * s, cy - 142 * s, s);
  drawCloud(cx + 25 * s, cy - 165 * s, s * 0.75);

  // Ground
  ctx.save();
  const groundGrad = ctx.createLinearGradient(0, h * 0.55, 0, h);
  groundGrad.addColorStop(0, '#86efac');
  groundGrad.addColorStop(0.6, '#4ade80');
  groundGrad.addColorStop(1, '#22c55e');
  ctx.fillStyle = groundGrad;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.66);
  ctx.quadraticCurveTo(w * 0.2, h * 0.56, w * 0.45, h * 0.63);
  ctx.quadraticCurveTo(w * 0.7, h * 0.7, w, h * 0.61);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = 2 * s;
  ctx.stroke();
  ctx.restore();

  // Tree
  ctx.save();
  const tx = cx - 110 * s;
  const ty = cy + 5 * s;
  ctx.fillStyle = '#713f12';
  ctx.beginPath();
  ctx.roundRect(tx - 8 * s, ty, 16 * s, 75 * s, 3 * s);
  ctx.fill();
  ctx.fillStyle = '#15803d';
  ctx.beginPath();
  ctx.arc(tx, ty - 12 * s, 34 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#22c55e';
  ctx.beginPath();
  ctx.arc(tx + 20 * s, ty - 22 * s, 26 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#4ade80';
  ctx.beginPath();
  ctx.arc(tx - 18 * s, ty - 25 * s, 22 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // House
  ctx.save();
  const hx = cx + 55 * s;
  const hy = cy + 15 * s;
  ctx.fillStyle = '#fee2e2';
  ctx.strokeStyle = '#fca5a5';
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.roundRect(hx, hy, 85 * s, 58 * s, 2 * s);
  ctx.fill();
  ctx.stroke();
  // Roof
  ctx.fillStyle = '#ef4444';
  ctx.strokeStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(hx - 12 * s, hy);
  ctx.lineTo(hx + 42.5 * s, hy - 42 * s);
  ctx.lineTo(hx + 97 * s, hy);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Door
  ctx.fillStyle = '#92400e';
  ctx.beginPath();
  ctx.roundRect(hx + 33 * s, hy + 22 * s, 19 * s, 36 * s, [3 * s, 3 * s, 0, 0]);
  ctx.fill();
  // Door knob
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.arc(hx + 47 * s, hy + 42 * s, 2.5 * s, 0, Math.PI * 2);
  ctx.fill();
  // Windows
  ctx.fillStyle = '#bfdbfe';
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 1.5 * s;
  ctx.fillRect(hx + 10 * s, hy + 12 * s, 16 * s, 16 * s);
  ctx.strokeRect(hx + 10 * s, hy + 12 * s, 16 * s, 16 * s);
  ctx.fillRect(hx + 60 * s, hy + 12 * s, 16 * s, 16 * s);
  ctx.strokeRect(hx + 60 * s, hy + 12 * s, 16 * s, 16 * s);
  // Window crosses
  ctx.beginPath();
  ctx.moveTo(hx + 18 * s, hy + 12 * s);
  ctx.lineTo(hx + 18 * s, hy + 28 * s);
  ctx.moveTo(hx + 10 * s, hy + 20 * s);
  ctx.lineTo(hx + 26 * s, hy + 20 * s);
  ctx.moveTo(hx + 68 * s, hy + 12 * s);
  ctx.lineTo(hx + 68 * s, hy + 28 * s);
  ctx.moveTo(hx + 60 * s, hy + 20 * s);
  ctx.lineTo(hx + 76 * s, hy + 20 * s);
  ctx.stroke();
  ctx.restore();

  // Flowers
  const drawFlower = (x: number, y: number, petalColor: string) => {
    ctx.save();
    ctx.fillStyle = petalColor;
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2) / 5 * i - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 5 * s, y + Math.sin(a) * 5 * s, 3.8 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(x, y, 2.8 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 1.8 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + 5 * s);
    ctx.lineTo(x, y + 20 * s);
    ctx.stroke();
    ctx.restore();
  };
  drawFlower(cx - 185 * s, cy + 75 * s, '#ec4899');
  drawFlower(cx - 158 * s, cy + 88 * s, '#a855f7');
  drawFlower(cx - 138 * s, cy + 78 * s, '#f43f5e');
  drawFlower(cx + 170 * s, cy + 65 * s, '#8b5cf6');
  drawFlower(cx + 198 * s, cy + 58 * s, '#ec4899');
  drawFlower(cx + 182 * s, cy + 78 * s, '#f97316');

  // Birds
  ctx.save();
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2 * s;
  ctx.lineCap = 'round';
  const drawBird = (x: number, y: number, sc: number) => {
    ctx.beginPath();
    ctx.moveTo(x - 8 * sc, y + 4 * sc);
    ctx.quadraticCurveTo(x - 3 * sc, y - 5 * sc, x, y);
    ctx.quadraticCurveTo(x + 3 * sc, y - 5 * sc, x + 8 * sc, y + 4 * sc);
    ctx.stroke();
  };
  drawBird(cx - 45 * s, cy - 152 * s, s);
  drawBird(cx - 22 * s, cy - 168 * s, s * 0.7);
  drawBird(cx - 60 * s, cy - 138 * s, s * 0.6);
  ctx.restore();

  // Welcome text
  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4f46e5';
  ctx.font = `bold ${Math.max(16, 20 * s)}px system-ui, -apple-system, sans-serif`;
  ctx.fillText('Welcome to Doodle Studio! ✨', cx, cy + 145 * s);
  ctx.fillStyle = '#94a3b8';
  ctx.font = `${Math.max(11, 13 * s)}px system-ui, -apple-system, sans-serif`;
  ctx.fillText('Pick a tool and start creating your masterpiece', cx, cy + 168 * s);
  ctx.restore();
}

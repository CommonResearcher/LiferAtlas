// Same 24-unit paths for the picker, the moving Leaflet marker and both video renderers.
export const motionPaths = {
  plane: "M10 10V4Q12 0 14 4V10L22 15V17L14 14V19L17 21V22L12 21L7 22V21L10 19V14L2 17V15Z",
  car: "M3 17V12L6 6H18L21 12V17H3ZM4 12H20M6 17V20M18 17V20M6 14.5H8M16 14.5H18",
  train: "M5 14V6Q5 3 8 3H16Q19 3 19 6V14Q19 17 16 17H8Q5 17 5 14ZM5 10H19M12 4V10M8 14H9M15 14H16M9 17L5 21M15 17L19 21",
  ship: "M6 16L3 12L12 9L21 12L18 16M6 11V6H18V11M10 6V3H14V6M12 10V16M3 20Q6 17 9 20Q12 22 15 20Q18 17 21 20",
  walk: "M15 4A1.6 1.6 0 1 1 11.8 4A1.6 1.6 0 1 1 15 4M6 12L8 8L12 7L16 11H20M12 7L10 14L15 16L16 21M10 14L8 19L4 21",
  bike: "M9 17A3.5 3.5 0 1 1 2 17A3.5 3.5 0 1 1 9 17M22 17A3.5 3.5 0 1 1 15 17A3.5 3.5 0 1 1 22 17M5.5 17L10 9H16L18.5 17M16 9L15 6H18M8 6H11M9 6L12 17H6L16 9",
};
export type MotionIcon = keyof typeof motionPaths;

export function drawMotionIcon(ctx: CanvasRenderingContext2D, icon: MotionIcon, x: number, y: number, color: string, scale = 1) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.scale(.72, .72);
  ctx.translate(-12, -12);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = 2.1;
  ctx.stroke(new Path2D(motionPaths[icon]));
  ctx.restore();
}

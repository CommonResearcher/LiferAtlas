// Same 24-unit paths for the picker, the moving Leaflet marker and both video renderers.
export const motionPaths = {
  plane: "M10 10V4Q12 0 14 4V10L22 15V17L14 14V19L17 21V22L12 21L7 22V21L10 19V14L2 17V15Z",
  car: "M6 5Q6 2 9 1H15Q18 2 18 5V8L20 10V11L18 10V21Q18 23 16 23H8Q6 23 6 21V10L4 11V10L6 8ZM7 7L8 11H16L17 7Q12 5 7 7ZM8 17L7 20H17L16 17Z",
  train: "M5 18V8Q5 1 12 1Q19 1 19 8V18L22 23H19L17 20H7L5 23H2ZM7 7V11H17V7Q12 5 7 7ZM7 14V16H10V14ZM14 14V16H17V14Z",
  ship: "M12 1Q19 6 20 12L18 22H6L4 12Q5 6 12 1ZM8 10V17H16V10ZM10 12H14V15H10Z",
  walk: "M16 3A2.3 2.3 0 1 1 11.4 3A2.3 2.3 0 1 1 16 3M5 12L7 7L13 6L17 10H21V12H16L14 10L13 14L17 16L18 23H15L14 18L10 16L9 20L4 23L3 21L7 18L10 9L9 9L7 13Z",
  bike: "M19 4A2 2 0 1 1 15 4A2 2 0 1 1 19 4M8 11L13 5L17 9H20V11H16L13 9L11 12L14 14V20H11V16L8 14ZM10 18A5 5 0 1 1 0 18A5 5 0 1 1 10 18M8 18A3 3 0 1 1 2 18A3 3 0 1 1 8 18M24 18A5 5 0 1 1 14 18A5 5 0 1 1 24 18M22 18A3 3 0 1 1 16 18A3 3 0 1 1 22 18",
};
export type MotionIcon = keyof typeof motionPaths;

// Use the projected segment so the heading follows the camera, including at departure.
export function motionHeading<T>(points: T[], progress: number, project: (point: T) => [number, number]) {
  const index = Math.min(points.length - 2, Math.floor(progress * (points.length - 1)));
  const [x, y] = project(points[index]);
  const [nextX, nextY] = project(points[index + 1]);
  return Math.atan2(nextY - y, nextX - x);
}

export function drawMotionIcon(ctx: CanvasRenderingContext2D, icon: MotionIcon, x: number, y: number, heading: number, scale = 1) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.translate(x, y);
  const sideView = icon === "walk" || icon === "bike";
  ctx.rotate(heading + (sideView ? 0 : Math.PI / 2));
  ctx.scale(scale, sideView && Math.cos(heading) < 0 ? -scale : scale);
  ctx.translate(-12, -12);
  const shape = new Path2D(motionPaths[icon]);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.stroke(shape);
  ctx.strokeStyle = "#205879"; // Match --atlas-accent-ink in the itinerary.
  ctx.lineWidth = 1.65;
  ctx.stroke(shape);
  ctx.restore();
}

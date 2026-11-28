export interface CameraState {
  x: number;
  y: number;
  z: number;
  zoom: number;
  viewportW: number;
  viewportH: number;
}

export const Y_SQUASH = 0.78;
export const Z_LIFT = 6.2; // Visual vertical pixels per meter of tree altitude

export function worldToScreen(
  wx: number,
  wy: number,
  wz: number,
  cam: CameraState,
): { x: number; y: number } {
  const sx = (wx - cam.x) * cam.zoom + cam.viewportW * 0.5;
  const sy =
    ((wy - cam.y) * Y_SQUASH - (wz - cam.z) * Z_LIFT) * cam.zoom +
    cam.viewportH * 0.52;
  return { x: sx, y: sy };
}

export function screenToWorldAtZ(
  sx: number,
  sy: number,
  wz: number,
  cam: CameraState,
): { x: number; y: number } {
  const wx = (sx - cam.viewportW * 0.5) / cam.zoom + cam.x;
  const wy =
    ((sy - cam.viewportH * 0.52) / cam.zoom + (wz - cam.z) * Z_LIFT) / Y_SQUASH +
    cam.y;
  return { x: wx, y: wy };
}

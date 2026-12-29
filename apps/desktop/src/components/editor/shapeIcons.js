// What each kind of shape is shown by: in the layers panel's rows and in the insert bar's menu.

import { Circle, Hexagon, Minus, MoveUpRight, Square, Star, Triangle } from "lucide-react";

export const SHAPE_ICONS = Object.freeze({
  rect: Square, ellipse: Circle, triangle: Triangle, polygon: Hexagon, star: Star, line: Minus, arrow: MoveUpRight,
});

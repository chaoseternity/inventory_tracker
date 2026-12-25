/**
 * The studio wall, as the map draws it. The boxes themselves are defined once, in
 * components/ShelfDiagram.tsx (also used by the location picker of the item form); this file
 * only groups them into the sections the new map shows. Client components only: the source
 * file is a client module.
 */
import { ALL_WALL_BOXES, TOP_GLASS_CABINETS, WALL_COLUMNS } from "@/components/ShelfDiagram"
import type { WallBox, WallSection } from "@/lib/client/map/model"

export const WALL_BOXES: WallBox[] = ALL_WALL_BOXES

export const WALL = {
  top: { id: "top", title: "Upper glass-door cabinets, left to right", boxes: TOP_GLASS_CABINETS as WallBox[] },
  locker: { id: "locker", title: WALL_COLUMNS.locker.title, boxes: [WALL_COLUMNS.locker.box as WallBox] },
  dry: {
    id: "dry",
    title: WALL_COLUMNS.dryCabBay.title,
    openShelf: WALL_COLUMNS.dryCabBay.openShelf as WallBox,
    cabinets: WALL_COLUMNS.dryCabBay.dryCabinets as WallBox[],
    boxes: [WALL_COLUMNS.dryCabBay.openShelf, ...WALL_COLUMNS.dryCabBay.dryCabinets] as WallBox[],
  },
  workbench: { id: "workbench", title: WALL_COLUMNS.workbench.title, boxes: WALL_COLUMNS.workbench.rows as WallBox[] },
  narrowTower: { id: "narrow-tower", title: WALL_COLUMNS.narrowTower.title, boxes: WALL_COLUMNS.narrowTower.rows as WallBox[] },
  wideTower: { id: "wide-tower", title: WALL_COLUMNS.wideTower.title, boxes: WALL_COLUMNS.wideTower.rows as WallBox[] },
}

export const WALL_SECTIONS: WallSection[] = [
  { id: WALL.top.id, title: "Upper glass-door cabinets", boxes: WALL.top.boxes },
  WALL.locker,
  { id: WALL.dry.id, title: WALL.dry.title, boxes: WALL.dry.boxes },
  WALL.workbench,
  WALL.narrowTower,
  WALL.wideTower,
]

// Single-Source-of-Truth 3D Spatial Layout Contract shared between Blender `.glb` assets and Three.js Runtime.

export type RoomAnchorId = 'center' | 'desk' | 'bed' | 'window' | 'cushion' | 'wardrobe';

export type MochiClipName =
  | 'Idle'
  | 'Walk'
  | 'Sit_Write'
  | 'Sit_Cushion'
  | 'Lean_Window'
  | 'Sleep_Bed'
  | 'Wave_Happy'
  | 'Eat_Snack';

export interface RoomAnchorSpec {
  id: RoomAnchorId;
  label: string;
  activityLabel: string;
  nightActivityLabel?: string;
  approachPos: [number, number, number];
  interactPos: [number, number, number];
  interactYaw: number;
  animation: MochiClipName;
  cameraFocus: [number, number, number];
}

export interface ObstacleBox2D {
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const ROOM_BOUNDS = {
  minX: -1.95,
  maxX: 1.95,
  minZ: -1.65,
  maxZ: 1.68,
  floorY: 0.0,
  deskLampLightPos: [-1.88, 0.92, 0.62] as [number, number, number],
  starLampLightPos: [-2.02, 1.62, 1.36] as [number, number, number],
  windowCenter: [0.55, 1.4, -1.9] as [number, number, number],
};

export const MOCHI_3D_LOCOMOTION = {
  standingHeight: 0.96,
  walkSpeedMps: 1.38,
  turnSpeedRadPerSec: 9.5,
};

export const ROOM_ANCHORS: Record<RoomAnchorId, RoomAnchorSpec> = {
  center: {
    id: 'center',
    label: '地毯中央',
    activityLabel: '正在小屋里陪着你',
    approachPos: [0.12, 0.0, 0.22],
    interactPos: [0.12, 0.0, 0.22],
    interactYaw: 0.0,
    animation: 'Idle',
    cameraFocus: [0.12, 0.56, 0.22],
  },
  desk: {
    id: 'desk',
    label: '暖光书桌',
    activityLabel: '正坐在书桌前认真写手账',
    nightActivityLabel: '正借着小台灯写今日日记',
    approachPos: [-0.72, 0.0, 1.0],
    interactPos: [-1.18, 0.34, 1.0],
    interactYaw: -Math.PI / 2,
    animation: 'Sit_Write',
    cameraFocus: [-1.45, 0.64, 1.0],
  },
  bed: {
    id: 'bed',
    label: '软绵小床',
    activityLabel: '正窝在小床上打盹休息',
    nightActivityLabel: '已经盖好小被子睡着啦',
    approachPos: [-0.46, 0.0, -0.82],
    interactPos: [-1.48, 0.39, -0.98],
    interactYaw: 0.0,
    animation: 'Sleep_Bed',
    cameraFocus: [-1.42, 0.5, -0.98],
  },
  window: {
    id: 'window',
    label: '落地窗台',
    activityLabel: '正趴在窗边看外面的云朵',
    nightActivityLabel: '正趴在窗边安静看月亮',
    approachPos: [0.55, 0.0, -1.22],
    interactPos: [0.55, 0.0, -1.52],
    interactYaw: Math.PI,
    animation: 'Lean_Window',
    cameraFocus: [0.55, 0.85, -1.6],
  },
  cushion: {
    id: 'cushion',
    label: '懒人坐垫',
    activityLabel: '正坐在地毯软垫上晃脚放空',
    approachPos: [0.32, 0.0, 0.52],
    interactPos: [0.74, 0.12, 0.52],
    interactYaw: -0.35,
    animation: 'Sit_Cushion',
    cameraFocus: [0.68, 0.45, 0.52],
  },
  wardrobe: {
    id: 'wardrobe',
    label: '木质衣柜',
    activityLabel: '站在衣柜前看新衣服',
    approachPos: [1.26, 0.0, -1.24],
    interactPos: [1.28, 0.0, -1.28],
    interactYaw: -0.55,
    animation: 'Wave_Happy',
    cameraFocus: [1.62, 0.88, -1.42],
  },
};

export const ROOM_OBSTACLES: ObstacleBox2D[] = [
  { name: 'bed', minX: -2.15, maxX: -0.84, minZ: -1.88, maxZ: 0.08 },
  { name: 'desk', minX: -2.18, maxX: -1.36, minZ: 0.4, maxZ: 1.6 },
  { name: 'wardrobe', minX: 1.48, maxX: 2.18, minZ: -1.88, maxZ: -1.0 },
];

export const GIFT_3D_ANCHORS: Record<
  string,
  { pos: [number, number, number]; rotY: number; scale: number; label: string }
> = {
  teddy_bear: { pos: [-1.82, 0.42, -1.55], rotY: 0.55, scale: 0.34, label: '泰迪小熊' },
  lop_bunny: { pos: [-1.12, 0.41, -1.58], rotY: -0.35, scale: 0.34, label: '垂耳兔玩偶' },
  retro_console: { pos: [-1.72, 0.63, 1.32], rotY: 0.42, scale: 0.24, label: '复古掌机' },
  star_lamp: { pos: [-2.02, 1.5, 1.36], rotY: 1.57, scale: 0.28, label: '星空夜灯' },
};

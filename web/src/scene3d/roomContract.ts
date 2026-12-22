// Single-Source-of-Truth 3D Spatial Layout Contract v4+ shared between Blender `.vrm` / `.glb` assets and Three.js Runtime.

export type RoomAnchorId =
  | 'center'
  | 'desk'
  | 'pc_desk'
  | 'bed'
  | 'window'
  | 'cushion'
  | 'wardrobe';

export type MochiClipName =
  | 'Idle'
  | 'Walk'
  | 'Sit_Write'
  | 'Sit_Cushion'
  | 'Lean_Window'
  | 'Sleep_Bed'
  | 'Wave_Happy'
  | 'Eat_Snack'
  | 'Sit_PC_Game';

export type Mochi3DFaceExpression =
  | 'neutral'
  | 'happy'
  | 'shy'
  | 'angry_puff'
  | 'crying'
  | 'thinking'
  | 'sleepy';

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
  wearHeadset?: boolean;
}

export interface ObstacleBox2D {
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const ROOM_BOUNDS = {
  minX: -1.92,
  maxX: 1.92,
  minZ: -1.64,
  maxZ: 1.66,
  wallMinX: -2.2,
  wallMaxX: 2.2,
  wallMinZ: -1.9,
  wallMaxZ: 1.9,
  ceilingY: 2.65,
  floorY: 0.0,
  deskLampLightPos: [-1.88, 0.92, 0.62] as [number, number, number],
  pcMonitorLightPos: [1.72, 0.92, 0.55] as [number, number, number],
  ceilingLightPos: [0.0, 2.48, 0.0] as [number, number, number],
  starLampLightPos: [-2.02, 1.62, 1.36] as [number, number, number],
  windowCenter: [0.55, 1.4, -1.9] as [number, number, number],
};

// v4+ ~4.1-Head Anime Companion Proportions (1.22m standing height)
export const MOCHI_3D_LOCOMOTION = {
  standingHeight: 1.22,
  walkSpeedMps: 1.35,
  turnSpeedRadPerSec: 8.8,
};

export const ROOM_ANCHORS: Record<RoomAnchorId, RoomAnchorSpec> = {
  center: {
    id: 'center',
    label: '地毯中央',
    activityLabel: '正在小屋里陪着你',
    approachPos: [0.05, 0.0, 0.18],
    interactPos: [0.05, 0.0, 0.18],
    interactYaw: 0.0,
    animation: 'Idle',
    cameraFocus: [0.05, 0.78, 0.18],
  },
  desk: {
    id: 'desk',
    label: '暖光书桌',
    activityLabel: '正坐在书桌前认真写手账',
    nightActivityLabel: '正借着小台灯写今日日记',
    approachPos: [-0.74, 0.0, 1.0],
    interactPos: [-1.25, 0.34, 1.0],
    interactYaw: -Math.PI / 2,
    animation: 'Sit_Write',
    cameraFocus: [-1.35, 0.84, 1.0],
  },
  pc_desk: {
    id: 'pc_desk',
    label: '电竞电脑桌',
    activityLabel: '正戴着猫耳耳机认真打游戏',
    nightActivityLabel: '正戴着猫耳耳机在屏幕光下打游戏',
    approachPos: [0.68, 0.0, 0.55],
    interactPos: [1.31, 0.36, 0.55],
    interactYaw: Math.PI / 2,
    animation: 'Sit_PC_Game',
    cameraFocus: [1.38, 0.88, 0.55],
    wearHeadset: true,
  },
  bed: {
    id: 'bed',
    label: '软绵小床',
    activityLabel: '正钻在被窝里小憩打盹',
    nightActivityLabel: '已经钻进温暖被窝睡着啦',
    approachPos: [-0.48, 0.0, -0.82],
    interactPos: [-1.49, 0.388, -1.1],
    interactYaw: 0.0,
    animation: 'Sleep_Bed',
    cameraFocus: [-1.46, 0.56, -1.42],
  },
  window: {
    id: 'window',
    label: '落地窗台',
    activityLabel: '正趴在窗边看外面的风景',
    nightActivityLabel: '正趴在窗边安静看月亮',
    approachPos: [0.55, 0.0, -1.18],
    interactPos: [0.55, 0.0, -1.5],
    interactYaw: Math.PI,
    animation: 'Lean_Window',
    cameraFocus: [0.55, 1.02, -1.6],
  },
  cushion: {
    id: 'cushion',
    label: '懒人坐垫',
    activityLabel: '正坐在地毯软垫上晃脚放空',
    approachPos: [0.12, 0.0, 0.48],
    interactPos: [0.36, 0.12, 0.52],
    interactYaw: -0.25,
    animation: 'Sit_Cushion',
    cameraFocus: [0.32, 0.64, 0.52],
  },
  wardrobe: {
    id: 'wardrobe',
    label: '木质衣柜',
    activityLabel: '站在衣柜前挑新衣服',
    approachPos: [1.18, 0.0, -1.24],
    interactPos: [1.22, 0.0, -1.28],
    interactYaw: 0.65,
    animation: 'Wave_Happy',
    cameraFocus: [1.52, 0.98, -1.42],
  },
};

export const ROOM_OBSTACLES: ObstacleBox2D[] = [
  { name: 'bed', minX: -2.15, maxX: -0.84, minZ: -1.88, maxZ: 0.08 },
  { name: 'nightstand', minX: -0.88, maxX: -0.44, minZ: -1.88, maxZ: -1.44 },
  { name: 'desk', minX: -2.18, maxX: -1.36, minZ: 0.4, maxZ: 1.6 },
  { name: 'wardrobe', minX: 1.48, maxX: 2.18, minZ: -1.88, maxZ: -1.0 },
  { name: 'pc_desk', minX: 1.4, maxX: 2.18, minZ: -0.16, maxZ: 1.26 },
  { name: 'right_decor', minX: 1.62, maxX: 2.18, minZ: 1.28, maxZ: 1.84 },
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

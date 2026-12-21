# MochiAgent — Kotlin ↔ WebView Bridge Contract

Package: `com.mochi.agent`
Assets served via `WebViewAssetLoader` at `https://appassets.androidplatform.net/assets/www/index.html`.
Sprites & room backgrounds live in `app/src/main/assets/media/` (accessible from both WebView at `https://appassets.androidplatform.net/assets/media/...` AND native `PetOverlayService` via `context.assets.open("media/...")` — single copy, zero APK bloat!).

## Media Files (`app/src/main/assets/media/`)
- `mochi_idle.png`, `mochi_happy.png`, `mochi_shy.png`, `mochi_thinking.png`, `mochi_sassy.png`, `mochi_sleepy.png`
- `mochi_peek_right.png` (flip horizontally via scaleX=-1 for left peek)
- `mochi_outfit_berry.png`, `mochi_outfit_lavender.png`
- `bg_sunset.jpg`, `bg_sakura.jpg`, `bg_starry.jpg`, `bg_rainy.jpg`
- `gift_teddy.png`, `gift_bunny.png`, `gift_console.png`, `gift_lamp.png`
- `mochi_icon.jpg`

## Enums
- Mood: `idle` | `happy` | `shy` | `thinking` | `sassy` | `sleepy`
- Theme: `sunset` | `sakura` | `starry` | `rainy`
- Outfit: `classic_cream` | `berry_pink` | `lavender_night`
- Source: `room` | `overlay` | `proactive` | `vault` | `system`
- MemoryType: `episodic` | `semantic` | `open_loop` | `secret` | `milestone`
- MemoryStatus: `active` | `resolved` | `superseded`
- LoopCategory: `promise` | `vent` | `issue`
- TimerActivity: `focus` | `watch_drama` | `gaming` | `sleep`
- Mode: `auto` | `live` | `demo`

## JS → Kotlin (`window.MochiNative`)
All return JSON strings unless noted void:
- `getBootstrapState(): String` -> `AppSnapshot`
- `sendMessage(text: String, source: String): String` -> `{"traceId":"..."}`
- `interact(actionJson: String): String` -> `{"ok":true,"traceId":"..."}`
- `savePersona(personaJson: String): String` -> `{"ok":true}`
- `saveSecret(content: String, pin: String): String` -> `{"ok":true,"secret":...,"reply":"..."}`
- `getSecrets(pin: String): String` -> `{"ok":true,"secrets":[...]}`
- `updateSecretPin(oldPin: String, newPin: String): String` -> `{"ok":true}`
- `queryMemories(query: String, includeSecrets: Boolean, limit: Int): String` -> `{"hits":[...],"excludedSecretsCount":Int}`
- `evaluateProactive(simJson: String): String` -> `{"ok":true,"scheduled":Boolean,"eval":...}`
- `dismissProactive(ignored: Boolean): String` -> `{"ok":true,"proactiveStatus":...}`
- `resetIgnoredStreak(): String` -> `{"ok":true,"proactiveStatus":...}`
- `updateSettings(settingsJson: String): String` -> `{"ok":true,"settings":...}`
- `testConnection(): String` -> `{"ok":true}` (emits `connection_test`)
- `toggleOverlay(enable: Boolean): String` -> `{"ok":true,"running":Boolean,"needsPermission":Boolean}`
- `requestOverlayPermission(): String` -> `{"ok":true}`
- `requestUsageStatsPermission(): String` -> `{"ok":true}`
- `requestNotificationPermission(): String` -> `{"ok":true}`
- `refreshPermissions(): String` -> `PermissionsDto`
- `resetDemoData(): String` -> `{"ok":true}`
- `exportTraces(): String` -> raw JSON string
- `copyToClipboard(text: String): Unit`
- `minimizeToHome(): Unit`

## Kotlin → JS (`window.__mochiRawEvent(jsonString)`)
Events: `snapshot`, `agent_status`, `agent_token`, `message_added`, `affect_updated`, `room_updated`, `timer_tick`, `trace_updated`, `memory_updated`, `journal_updated`, `proactive_fired`, `proactive_scheduled`, `sync_progress`, `overlay_updated`, `connection_test`, `toast`, `embodied_action`.

## 3D Embodied Room & Avatar Contract (`web/src/scene3d/roomContract.ts`)
- **3D Assets (`web/public/models/` → `app/src/main/assets/www/models/`, uncompressed in `build.gradle.kts`)**:
  - Current v3.1 Baseline: `cozy_bedroom.glb`, `mochi_classic.glb`, `mochi_berry.glb`, `mochi_lavender.glb`, `mochi_face_atlas_{classic,berry,lavender}.png`.
  - Planned v4 Upgrade (see [3D_CHARACTER_AND_SCENE_ROADMAP.md](3D_CHARACTER_AND_SCENE_ROADMAP.md)): Modular VRM 1.0 character assets (`.vrm`), motion-captured `.vrma` clips, and dual-UV Cycles Baked-GI bedroom `.glb` + Day/Sunset/Night lightmaps.
- **Room Anchors (`RoomAnchorId`)**: `center` | `desk` | `bed` | `window` | `cushion` | `wardrobe` | `pc_desk`
- **Conversational Embodied Tool & Event (`perform_room_action` → `embodied_action`)**:
  - Payload: `{ type: 'embodied_action', anchorId: RoomAnchorId, wearHeadset?: boolean, expression?: Mochi3DFaceExpression, activitySubtitle?: string, thought?: string }`
  - Drives autonomous 3D pathfinding, dual-state bed quilt (`Bed_Quilt_Folded` ↔ `Bed_Quilt_Covered`), PC gaming headset equip (`Headset_Prop`), and facial expression transitions.

package com.mochi.agent.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.text.InputFilter
import android.text.InputType
import android.text.TextUtils
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.mochi.agent.MainActivity
import com.mochi.agent.MochiApplication
import com.mochi.agent.R
import com.mochi.agent.core.AgentEventBus
import com.mochi.agent.core.AppRuntime
import com.mochi.agent.model.AffectDto
import com.mochi.agent.model.AppSnapshotDto
import com.mochi.agent.model.Catalog
import com.mochi.agent.model.MessageDto
import com.mochi.agent.model.PersonaDto
import com.mochi.agent.model.ProactiveEvalDto
import com.mochi.agent.model.RoomDto
import com.mochi.agent.model.SimulationRequest
import com.mochi.agent.model.TimerDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Native Android floating desktop pet ForegroundService.
 * Coordinates compact TYPE_APPLICATION_OVERLAY windows so touches outside Mochi
 * always pass straight through to underlying apps.
 */
class PetOverlayService : Service() {

    private lateinit var runtime: AppRuntime
    private lateinit var windowManager: WindowManager
    private var notificationManager: NotificationManager? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var heartbeatJob: Job? = null
    private var unsubscribeBus: (() -> Unit)? = null

    // Lifecycle guards
    @Volatile
    private var isDestroyedService = false
    private var isForegroundStarted = false
    private var isPetAttached = false
    private var isBubbleAttached = false
    private var isComposerAttached = false
    private var isMenuAttached = false

    // Screen metrics (physical coordinates matching FLAG_LAYOUT_NO_LIMITS)
    private var screenW = 1080
    private var screenH = 2340
    private var statusBarH = 72
    private var navBarH = 64
    private var touchSlop = 16

    // Synchronized pet state
    private var currentMode = MODE_ACTIVE
    private var currentMood = "idle"
    private var currentOutfit = "classic_cream"
    private var currentTimer = TimerDto()
    private var personaName = "麻薯"
    private var isThinking = false

    // Sprite cache (never recycled while in use; references cleared onDestroy)
    private val bitmapCache = HashMap<String, Bitmap>()
    private val missingAssets = HashSet<String>()
    private var currentLoadedAsset: String? = null
    private var fallbackDrawable: Drawable? = null

    // Notification throttling
    private var lastNotifAtMs = 0L
    private var lastNotifTitle = ""
    private var lastNotifText = ""

    // Window 1: Pet avatar
    private var petRoot: FrameLayout? = null
    private var petSpriteHolder: FrameLayout? = null
    private var petImage: ImageView? = null
    private var heartPopView: TextView? = null
    private var proactiveDot: View? = null
    private var timerPill: TextView? = null
    private var petParams: WindowManager.LayoutParams? = null

    // Window 2: Speech bubble
    private var bubbleRoot: FrameLayout? = null
    private var bubbleCard: LinearLayout? = null
    private var proactiveTag: TextView? = null
    private var bubbleText: TextView? = null
    private var bubbleCloseHit: FrameLayout? = null
    private var bubbleParams: WindowManager.LayoutParams? = null
    private var isBubbleThinking = false
    private var isCurrentBubbleProactive = false
    private var proactiveBubbleAcknowledged = false
    private var thinkingBaseLabel: String? = null
    private var thinkingDotStep = 0
    private var bubbleHideRunnable: Runnable? = null
    private var thinkingDotsRunnable: Runnable? = null

    // Proactive delivery deduplication & silent peek queue
    private var lastDeliveredProactiveId: String? = null
    private var lastBuzzedProactiveId: String? = null
    private var pendingSilentProactiveText: String? = null

    // Window 3: Floating quick-chat composer
    private var composerRoot: DismissibleFrameLayout? = null
    private var composerPanel: LinearLayout? = null
    private var composerEditText: ComposerEditText? = null
    private var composerParams: WindowManager.LayoutParams? = null
    private var composerShownAtMs = 0L
    private var composerHiddenByOutsideAtMs = 0L

    // Mini action menu (long-press pill)
    private var menuRoot: DismissibleFrameLayout? = null
    private var menuCard: LinearLayout? = null
    private var menuTimerBtn: TextView? = null
    private var menuPeekBtn: TextView? = null
    private var menuParams: WindowManager.LayoutParams? = null
    private var menuShownAtMs = 0L

    // Animators
    private var breathingAnimator: ObjectAnimator? = null
    private var snapAnimator: ValueAnimator? = null
    private var squishAnimator: AnimatorSet? = null
    private var dotPulseAnimator: ObjectAnimator? = null
    private var heartAnimator: AnimatorSet? = null
    private var wiggleAnimator: ObjectAnimator? = null

    // Gesture state
    private var pendingSingleTapRunnable: Runnable? = null
    private var longPressRunnable: Runnable? = null
    private var lastTapUpTime = 0L
    private var suppressNextSingleTap = false

    // Cached pixel dimensions
    private val activeW get() = dp(92)
    private val activeH get() = dp(108)
    private val peekW get() = dp(64)
    private val peekH get() = dp(92)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isDestroyedService = false
        runtime = AppRuntime.get(this)
        windowManager = getSystemService(WindowManager::class.java)
        notificationManager = getSystemService(NotificationManager::class.java)
        touchSlop = ViewConfiguration.get(this).scaledTouchSlop.coerceAtLeast(dp(6))

        loadInitialState()
        refreshScreenMetrics()
        ensureForeground()

        unsubscribeBus = AgentEventBus.subscribe { event, _ ->
            mainHandler.post {
                if (!isDestroyedService) {
                    handleBusEvent(event)
                }
            }
        }

        startHeartbeat()

        if (Settings.canDrawOverlays(this)) {
            attachPetWindow()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureForeground()

        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }

        refreshScreenMetrics()
        if (!isPetAttached) {
            attachPetWindow()
        } else {
            runtime.updateOverlayState(true, currentMode)
            updateNotification(force = true)
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (isDestroyedService) return
        refreshScreenMetrics()
        reclampPetToBounds()
        if (isBubbleAttached) repositionBubble()
        if (isMenuAttached) repositionActionMenu()
    }

    override fun onDestroy() {
        isDestroyedService = true
        unsubscribeBus?.invoke()
        unsubscribeBus = null

        heartbeatJob?.cancel()
        heartbeatJob = null
        serviceScope.cancel()

        mainHandler.removeCallbacksAndMessages(null)
        pendingSingleTapRunnable = null
        longPressRunnable = null
        bubbleHideRunnable = null
        thinkingDotsRunnable = null

        cancelAllAnimations()

        hideComposer(fromOutside = false)
        hideActionMenu()
        hideBubble()
        detachPetWindow()

        bitmapCache.clear()
        missingAssets.clear()
        currentLoadedAsset = null
        fallbackDrawable = null

        runtime.updateOverlayState(false, MODE_HIDDEN)
        runCatching {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        }
        super.onDestroy()
    }

    // -------------------------------------------------------------------------
    // Initial state & autonomous heartbeat
    // -------------------------------------------------------------------------

    private fun loadInitialState() {
        runCatching {
            personaName = runtime.repo.getPersona().name.ifBlank { "麻薯" }
            currentMood = runtime.repo.getAffect().mood.ifBlank { "idle" }
            val room = runtime.repo.getRoom()
            currentOutfit = room.outfit.ifBlank { "classic_cream" }
            currentTimer = room.timer
        }
    }

    private fun startHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = serviceScope.launch {
            while (isActive) {
                delay(HEARTBEAT_INTERVAL_MS)
                runCatching {
                    runtime.orchestrator.evaluateProactive(SimulationRequest())
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Foreground notification
    // -------------------------------------------------------------------------

    private fun ensureForeground() {
        if (isForegroundStarted) return
        val notif = buildNotification()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceCompat.startForeground(
                    this,
                    NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                ServiceCompat.startForeground(this, NOTIF_ID, notif, 0)
            }
            isForegroundStarted = true
        }.onFailure {
            runCatching {
                startForeground(NOTIF_ID, notif)
                isForegroundStarted = true
            }
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPi = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, PetOverlayService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            this,
            103,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val (title, text) = computeNotificationCopy()
        lastNotifTitle = title
        lastNotifText = text
        lastNotifAtMs = SystemClock.uptimeMillis()

        return NotificationCompat.Builder(this, MochiApplication.CHANNEL_PET)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openPi)
            .addAction(0, "收起桌宠", stopPi)
            .build()
    }

    private fun computeNotificationCopy(): Pair<String, String> {
        val moodLabel = Catalog.moodLabel(currentMood)
        return if (currentTimer.active) {
            val state = if (currentTimer.paused) "已暂停" else "进行中"
            val title = "$personaName · ${currentTimer.label} ${formatSeconds(currentTimer.remainingSeconds)}"
            val text = "$state · 心情：$moodLabel · 点击回到小屋"
            title to text
        } else {
            val title = "$personaName 正在桌面陪你"
            val status = if (isPeeking()) "贴边悄悄看着你" else "心情：$moodLabel"
            title to "$status · 点击打开小屋"
        }
    }

    private fun updateNotification(force: Boolean = false) {
        if (!isForegroundStarted || isDestroyedService) return
        val now = SystemClock.uptimeMillis()
        if (!force && now - lastNotifAtMs < NOTIF_THROTTLE_MS) return
        val (title, text) = computeNotificationCopy()
        if (!force && title == lastNotifTitle && text == lastNotifText) return
        runCatching {
            notificationManager?.notify(NOTIF_ID, buildNotification())
        }
    }

    // -------------------------------------------------------------------------
    // Window 1: Pet avatar view
    // -------------------------------------------------------------------------

    @SuppressLint("ClickableViewAccessibility")
    private fun attachPetWindow() {
        if (isPetAttached || !Settings.canDrawOverlays(this)) return

        val root = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
        }

        // Separate holder keeps breathing/squish scaleX independent from sprite horizontal flip
        val holder = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
        }

        val image = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            adjustViewBounds = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        holder.addView(
            image,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(holder, createHolderLayoutParams(peeking = false))

        val heart = TextView(this).apply {
            text = "♥"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
            setTextColor(Color.parseColor("#FF6B8B"))
            setTypeface(typeface, Typeface.BOLD)
            setShadowLayer(dpF(4f), 0f, dpF(1f), Color.parseColor("#55FF4D79"))
            alpha = 0f
            visibility = View.INVISIBLE
        }
        root.addView(
            heart,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply {
                topMargin = dp(4)
            }
        )

        val dot = View(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#FF8A3D"))
                setStroke(dp(2), Color.parseColor("#FFFDF9"))
            }
            elevation = dpF(4f)
            visibility = View.GONE
        }
        root.addView(dot, createDotLayoutParams(MODE_ACTIVE))

        val pill = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            setTextColor(Color.WHITE)
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            fontFeatureSettings = "tnum"
            gravity = Gravity.CENTER
            includeFontPadding = false
            maxLines = 1
            setPadding(dp(7), dp(2), dp(7), dp(2))
            elevation = dpF(3f)
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(999f)
                setColor(Color.parseColor("#F0EB8A24"))
                setStroke(dp(1), Color.parseColor("#FFF7ED"))
            }
            visibility = View.GONE
        }
        root.addView(
            pill,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            ).apply {
                bottomMargin = dp(1)
            }
        )

        val initX = (screenW - activeW - dp(12)).coerceAtLeast(dp(4))
        val safeMaxY = (screenH - navBarH - activeH).coerceAtLeast(statusBarH)
        val initY = (screenH * 0.42f).roundToInt().coerceIn(statusBarH, safeMaxY)

        val params = createOverlayParams(
            width = activeW,
            height = activeH,
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            gravity = Gravity.TOP or Gravity.START
        ).apply {
            x = initX
            y = initY
        }

        petRoot = root
        petSpriteHolder = holder
        petImage = image
        heartPopView = heart
        proactiveDot = dot
        timerPill = pill
        petParams = params

        root.setOnTouchListener(PetTouchListener())
        holder.post {
            holder.pivotX = holder.width / 2f
            holder.pivotY = holder.height.toFloat()
        }

        val added = runCatching {
            windowManager.addView(root, params)
        }.isSuccess

        if (!added) {
            petRoot = null
            petSpriteHolder = null
            petImage = null
            heartPopView = null
            proactiveDot = null
            timerPill = null
            petParams = null
            stopSelf()
            return
        }

        isPetAttached = true
        currentMode = MODE_ACTIVE
        updatePetSprite(force = true)
        updateTimerBadge()
        runtime.updateOverlayState(true, currentMode)
        startBreathing()
        updateNotification(force = true)
    }

    private fun detachPetWindow() {
        val root = petRoot
        if (isPetAttached && root != null) {
            runCatching { windowManager.removeView(root) }
        }
        isPetAttached = false
        petRoot = null
        petSpriteHolder = null
        petImage = null
        heartPopView = null
        proactiveDot = null
        timerPill = null
        petParams = null
    }

    private fun createHolderLayoutParams(peeking: Boolean): FrameLayout.LayoutParams {
        return if (peeking) {
            FrameLayout.LayoutParams(dp(60), dp(76), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply {
                topMargin = dp(4)
            }
        } else {
            FrameLayout.LayoutParams(dp(84), dp(84), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply {
                topMargin = dp(10)
            }
        }
    }

    private fun createDotLayoutParams(mode: String): FrameLayout.LayoutParams {
        val size = dp(12)
        return when (mode) {
            MODE_PEEK_RIGHT -> FrameLayout.LayoutParams(size, size, Gravity.TOP or Gravity.START).apply {
                topMargin = dp(10)
                marginStart = dp(6)
            }
            MODE_PEEK_LEFT -> FrameLayout.LayoutParams(size, size, Gravity.TOP or Gravity.END).apply {
                topMargin = dp(10)
                marginEnd = dp(6)
            }
            else -> FrameLayout.LayoutParams(size, size, Gravity.TOP or Gravity.END).apply {
                topMargin = dp(12)
                marginEnd = dp(10)
            }
        }
    }

    private fun updatePetLayout() {
        val root = petRoot ?: return
        val params = petParams ?: return
        if (!isPetAttached || isDestroyedService) return
        runCatching { windowManager.updateViewLayout(root, params) }
    }

    private fun applyPetMode(mode: String) {
        val changed = currentMode != mode
        currentMode = mode
        val peeking = isPeeking()

        petParams?.let { params ->
            params.width = if (peeking) peekW else activeW
            params.height = if (peeking) peekH else activeH
        }
        petSpriteHolder?.let { holder ->
            holder.layoutParams = createHolderLayoutParams(peeking)
            holder.post {
                holder.pivotX = holder.width / 2f
                holder.pivotY = holder.height.toFloat()
            }
        }
        proactiveDot?.layoutParams = createDotLayoutParams(mode)
        timerPill?.let { pill ->
            pill.setTextSize(TypedValue.COMPLEX_UNIT_SP, if (peeking) 9.5f else 10.5f)
            pill.setPadding(if (peeking) dp(5) else dp(7), dp(1.5f), if (peeking) dp(5) else dp(7), dp(1.5f))
        }

        updatePetSprite(force = changed)
        if (changed) {
            runtime.updateOverlayState(true, currentMode)
            updateNotification(force = true)
        }
    }

    private fun isPeeking(): Boolean = currentMode == MODE_PEEK_LEFT || currentMode == MODE_PEEK_RIGHT

    private fun updateTimerBadge() {
        val pill = timerPill ?: return
        if (!currentTimer.active) {
            pill.visibility = View.GONE
            return
        }
        val formatted = formatSeconds(currentTimer.remainingSeconds)
        pill.text = if (currentTimer.paused) "⏸ $formatted" else formatted
        pill.visibility = View.VISIBLE
        val bg = pill.background as? GradientDrawable
        bg?.setColor(
            if (currentTimer.paused) Color.parseColor("#E0A07A56")
            else Color.parseColor("#F0EB8A24")
        )
    }

    private fun setProactiveDotVisible(visible: Boolean) {
        val dot = proactiveDot ?: return
        if (visible) {
            dot.visibility = View.VISIBLE
            startDotPulse()
        } else {
            stopDotPulse()
            dot.visibility = View.GONE
        }
    }

    private fun reclampPetToBounds() {
        val params = petParams ?: return
        if (!isPetAttached) return
        val maxY = (screenH - navBarH - params.height).coerceAtLeast(statusBarH)
        params.y = params.y.coerceIn(statusBarH, maxY)
        params.x = when (currentMode) {
            MODE_PEEK_LEFT -> -dp(4)
            MODE_PEEK_RIGHT -> screenW - peekW + dp(4)
            else -> params.x.coerceIn(dp(4), (screenW - activeW - dp(4)).coerceAtLeast(dp(4)))
        }
        updatePetLayout()
    }

    // -------------------------------------------------------------------------
    // Sprite loading & caching
    // -------------------------------------------------------------------------

    private fun resolveSpriteAssetName(): String {
        if (isPeeking()) return "mochi_peek_right.png"
        val effectiveMood = if (isThinking) "thinking" else currentMood
        val safeMood = if (effectiveMood in VALID_MOODS) effectiveMood else "idle"
        return when (currentOutfit) {
            "berry_pink" -> if (safeMood == "idle") "mochi_outfit_berry.png" else "mochi_berry_$safeMood.png"
            "lavender_night" -> if (safeMood == "idle") "mochi_outfit_lavender.png" else "mochi_lavender_$safeMood.png"
            else -> "mochi_$safeMood.png"
        }
    }

    private fun loadSpriteBitmap(assetName: String): Bitmap? {
        bitmapCache[assetName]?.let { return it }
        if (assetName in missingAssets) return null

        val path = "www/media/$assetName"
        val targetPx = dp(112).coerceAtLeast(256)
        val decoded = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            assets.open(path).use { BitmapFactory.decodeStream(it, null, bounds) }

            var sampleSize = 1
            if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                while ((bounds.outWidth / (sampleSize * 2)) >= targetPx &&
                    (bounds.outHeight / (sampleSize * 2)) >= targetPx
                ) {
                    sampleSize *= 2
                }
            }

            val opts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            assets.open(path).use { BitmapFactory.decodeStream(it, null, opts) }
        }.getOrNull()

        if (decoded != null) {
            bitmapCache[assetName] = decoded
        } else {
            missingAssets.add(assetName)
        }
        return decoded
    }

    private fun updatePetSprite(force: Boolean = false) {
        val image = petImage ?: return
        image.scaleX = if (currentMode == MODE_PEEK_LEFT) -1f else 1f

        val primary = resolveSpriteAssetName()
        if (!force && currentLoadedAsset == primary && image.drawable != null) return

        val bitmap = loadSpriteBitmap(primary)
            ?: if (primary != "mochi_idle.png") loadSpriteBitmap("mochi_idle.png") else null

        if (bitmap != null) {
            image.setImageBitmap(bitmap)
            currentLoadedAsset = primary
        } else {
            val fallback = fallbackDrawable ?: MochiFallbackDrawable().also { fallbackDrawable = it }
            image.setImageDrawable(fallback)
            currentLoadedAsset = null
        }
    }

    // -------------------------------------------------------------------------
    // Tactile gestures & pet animations
    // -------------------------------------------------------------------------

    private inner class PetTouchListener : View.OnTouchListener {
        private var downRawX = 0f
        private var downRawY = 0f
        private var downWinX = 0
        private var downWinY = 0
        private var isDragging = false
        private var longPressTriggered = false

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouch(v: View, event: MotionEvent): Boolean {
            val params = petParams ?: return false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    downWinX = params.x
                    downWinY = params.y
                    isDragging = false
                    longPressTriggered = false
                    suppressNextSingleTap = isComposerAttached ||
                        (SystemClock.uptimeMillis() - composerHiddenByOutsideAtMs) < 160L

                    snapAnimator?.cancel()
                    if (isMenuAttached) hideActionMenu()

                    if (squishAnimator?.isRunning != true) {
                        pauseBreathing()
                        petSpriteHolder?.animate()?.cancel()
                        petSpriteHolder?.animate()
                            ?.scaleX(0.95f)
                            ?.scaleY(0.95f)
                            ?.setDuration(75L)
                            ?.start()
                    }

                    cancelLongPress()
                    val lp = Runnable {
                        if (!isDragging && isPetAttached && !isDestroyedService) {
                            longPressTriggered = true
                            cancelPendingSingleTap()
                            restorePressScale()
                            v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                            showActionMenu()
                        }
                    }
                    longPressRunnable = lp
                    mainHandler.postDelayed(lp, LONG_PRESS_TIMEOUT_MS)
                    return true
                }

                MotionEvent.ACTION_MOVE -> {
                    if (longPressTriggered) return true
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY

                    if (!isDragging && hypot(dx.toDouble(), dy.toDouble()) > touchSlop) {
                        isDragging = true
                        cancelLongPress()
                        cancelPendingSingleTap()
                        restorePressScale()
                        pauseBreathing()
                        hideComposer(fromOutside = false)
                        hideActionMenu()
                    }

                    if (isDragging) {
                        if (isPeeking() && event.rawX > screenW * 0.18f && event.rawX < screenW * 0.82f) {
                            applyPetMode(MODE_ACTIVE)
                            downWinX = (event.rawX - activeW / 2f).roundToInt()
                            downWinY = (event.rawY - activeH / 2f).roundToInt()
                            downRawX = event.rawX
                            downRawY = event.rawY
                        }
                        val curDx = event.rawX - downRawX
                        val curDy = event.rawY - downRawY
                        val minY = statusBarH - dp(24)
                        val maxY = (screenH - navBarH - params.height + dp(24)).coerceAtLeast(minY)
                        params.x = (downWinX + curDx).roundToInt()
                        params.y = (downWinY + curDy).roundToInt().coerceIn(minY, maxY)
                        updatePetLayout()
                        if (isBubbleAttached) repositionBubble()
                    }
                    return true
                }

                MotionEvent.ACTION_UP -> {
                    cancelLongPress()
                    if (longPressTriggered) {
                        longPressTriggered = false
                        resumeBreathing()
                        return true
                    }

                    if (isDragging) {
                        isDragging = false
                        settleAfterDrag()
                        resumeBreathing()
                        return true
                    }

                    restorePressScale(resumeAfter = true)

                    val now = SystemClock.uptimeMillis()
                    if (pendingSingleTapRunnable != null && now - lastTapUpTime <= DOUBLE_TAP_TIMEOUT_MS) {
                        cancelPendingSingleTap()
                        lastTapUpTime = 0L
                        onPetDoubleTap()
                    } else {
                        lastTapUpTime = now
                        cancelPendingSingleTap()
                        val tap = Runnable {
                            pendingSingleTapRunnable = null
                            if (isPetAttached && !isDestroyedService) {
                                onPetSingleTap()
                            }
                        }
                        pendingSingleTapRunnable = tap
                        mainHandler.postDelayed(tap, DOUBLE_TAP_TIMEOUT_MS)
                    }
                    v.performClick()
                    return true
                }

                MotionEvent.ACTION_CANCEL -> {
                    cancelLongPress()
                    cancelPendingSingleTap()
                    restorePressScale()
                    if (isDragging) {
                        isDragging = false
                        settleAfterDrag()
                    }
                    longPressTriggered = false
                    resumeBreathing()
                    return true
                }
            }
            return false
        }
    }

    private fun cancelLongPress() {
        longPressRunnable?.let { mainHandler.removeCallbacks(it) }
        longPressRunnable = null
    }

    private fun cancelPendingSingleTap() {
        pendingSingleTapRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingSingleTapRunnable = null
    }

    private fun restorePressScale(resumeAfter: Boolean = false) {
        if (squishAnimator?.isRunning == true) return
        val holder = petSpriteHolder ?: return
        holder.animate().cancel()
        val anim = holder.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(90L)
        if (resumeAfter) {
            anim.withEndAction {
                if (!isDestroyedService && isPetAttached && squishAnimator?.isRunning != true) {
                    resumeBreathing()
                }
            }
        }
        anim.start()
    }

    private fun settleAfterDrag() {
        val params = petParams ?: return
        val centerX = params.x + params.width / 2f
        val centerY = params.y + params.height / 2f

        when {
            centerX < screenW * 0.24f -> snapToPeek(MODE_PEEK_LEFT, centerX, centerY)
            centerX > screenW * 0.76f -> snapToPeek(MODE_PEEK_RIGHT, centerX, centerY)
            else -> {
                if (isPeeking()) {
                    applyPetMode(MODE_ACTIVE)
                    params.x = (centerX - activeW / 2f).roundToInt()
                    params.y = (centerY - activeH / 2f).roundToInt()
                    updatePetLayout()
                }
                val minX = dp(4)
                val maxX = (screenW - activeW - dp(4)).coerceAtLeast(minX)
                val maxY = (screenH - navBarH - activeH).coerceAtLeast(statusBarH)
                val targetX = params.x.coerceIn(minX, maxX)
                val targetY = params.y.coerceIn(statusBarH, maxY)
                animatePetPosition(targetX, targetY, durationMs = 200L, overshoot = false)
            }
        }
    }

    private fun snapToPeek(targetMode: String, curCenterX: Float? = null, curCenterY: Float? = null) {
        val params = petParams ?: return
        val cx = curCenterX ?: (params.x + params.width / 2f)
        val cy = curCenterY ?: (params.y + params.height / 2f)

        applyPetMode(targetMode)
        params.x = (cx - peekW / 2f).roundToInt()
        params.y = (cy - peekH / 2f).roundToInt()
        updatePetLayout()

        val targetX = if (targetMode == MODE_PEEK_LEFT) -dp(4) else screenW - peekW + dp(4)
        val maxY = (screenH - navBarH - peekH).coerceAtLeast(statusBarH)
        val targetY = params.y.coerceIn(statusBarH, maxY)
        animatePetPosition(targetX, targetY, durationMs = 260L, overshoot = false)
    }

    private fun snapToNearestEdge() {
        val params = petParams ?: return
        val centerX = params.x + params.width / 2f
        snapToPeek(if (centerX < screenW / 2f) MODE_PEEK_LEFT else MODE_PEEK_RIGHT)
    }

    private fun hopOutFromPeek(revealPending: Boolean = true) {
        val params = petParams ?: return
        if (!isPeeking()) return
        val wasLeft = currentMode == MODE_PEEK_LEFT
        val centerY = params.y + params.height / 2f

        applyPetMode(MODE_ACTIVE)
        params.x = if (wasLeft) -dp(18) else screenW - activeW + dp(18)
        val maxY = (screenH - navBarH - activeH).coerceAtLeast(statusBarH)
        val targetY = (centerY - activeH / 2f).roundToInt().coerceIn(statusBarH, maxY)
        params.y = targetY
        updatePetLayout()

        val targetX = if (wasLeft) {
            dp(48)
        } else {
            (screenW - activeW - dp(48)).coerceAtLeast(dp(8))
        }
        animatePetPosition(targetX, targetY, durationMs = 290L, overshoot = true) {
            playSquishBounce()
            if (revealPending) {
                revealPendingSilentProactiveIfAny()
            }
        }
    }

    private fun animatePetPosition(
        targetX: Int,
        targetY: Int,
        durationMs: Long,
        overshoot: Boolean,
        onEnd: (() -> Unit)? = null
    ) {
        val params = petParams ?: return
        snapAnimator?.cancel()
        val startX = params.x
        val startY = params.y
        if (startX == targetX && startY == targetY) {
            if (isBubbleAttached) repositionBubble()
            onEnd?.invoke()
            return
        }

        val anim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = durationMs
            interpolator = if (overshoot) OvershootInterpolator(1.25f) else DecelerateInterpolator(1.6f)
            addUpdateListener { va ->
                if (!isPetAttached || isDestroyedService) {
                    va.cancel()
                    return@addUpdateListener
                }
                val f = va.animatedValue as Float
                params.x = (startX + (targetX - startX) * f).roundToInt()
                params.y = (startY + (targetY - startY) * f).roundToInt()
                updatePetLayout()
                if (isBubbleAttached) repositionBubble()
            }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }
                override fun onAnimationEnd(animation: Animator) {
                    if (!cancelled && isPetAttached && !isDestroyedService) {
                        if (isBubbleAttached) repositionBubble()
                        onEnd?.invoke()
                    }
                }
            })
        }
        snapAnimator = anim
        anim.start()
    }

    private fun onPetSingleTap() {
        if (isPeeking()) {
            hopOutFromPeek(revealPending = true)
            return
        }
        if (revealPendingSilentProactiveIfAny()) {
            return
        }
        if (suppressNextSingleTap) {
            suppressNextSingleTap = false
            return
        }
        if (isComposerAttached) {
            hideComposer(fromOutside = false)
        } else {
            showComposer()
        }
    }

    private fun onPetDoubleTap() {
        hideComposer(fromOutside = false)
        hideActionMenu()
        if (isPeeking()) {
            hopOutFromPeek(revealPending = false)
        }
        playSquishBounce()
        spawnHeartPop()
        performGentleHaptic()
        runtime.orchestrator.handlePerceptionEvent("[EVENT:POKE]", "在桌面摸了摸麻薯", "overlay")
    }

    private fun revealPendingSilentProactiveIfAny(): Boolean {
        val pending = pendingSilentProactiveText ?: return false
        pendingSilentProactiveText = null
        setProactiveDotVisible(false)
        showReplyBubble(pending, isProactive = true)
        return true
    }

    private fun startBreathing() {
        val holder = petSpriteHolder ?: return
        breathingAnimator?.cancel()
        val anim = ObjectAnimator.ofPropertyValuesHolder(
            holder,
            PropertyValuesHolder.ofFloat(View.TRANSLATION_Y, 0f, -dpF(3f)),
            PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.028f)
        ).apply {
            duration = 1100L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = AccelerateDecelerateInterpolator()
        }
        breathingAnimator = anim
        anim.start()
    }

    private fun pauseBreathing() {
        breathingAnimator?.takeIf { it.isRunning && !it.isPaused }?.pause()
    }

    private fun resumeBreathing() {
        if (isDestroyedService || !isPetAttached) return
        if (squishAnimator?.isRunning == true) return
        val anim = breathingAnimator
        if (anim == null) {
            startBreathing()
        } else if (anim.isPaused) {
            anim.resume()
        } else if (!anim.isStarted) {
            anim.start()
        }
    }

    private fun playSquishBounce() {
        val holder = petSpriteHolder ?: return
        pauseBreathing()
        squishAnimator?.cancel()
        holder.animate().cancel()

        val sx = ObjectAnimator.ofFloat(holder, View.SCALE_X, 1f, 1.18f, 0.90f, 1.05f, 1f)
        val sy = ObjectAnimator.ofFloat(holder, View.SCALE_Y, 1f, 0.84f, 1.12f, 0.96f, 1f)
        val ty = ObjectAnimator.ofFloat(holder, View.TRANSLATION_Y, 0f, dpF(3f), -dpF(6f), dpF(1f), 0f)
        val set = AnimatorSet().apply {
            playTogether(sx, sy, ty)
            duration = 380L
            interpolator = DecelerateInterpolator()
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (!isDestroyedService && isPetAttached) {
                        holder.scaleX = 1f
                        holder.scaleY = 1f
                        holder.translationY = 0f
                        resumeBreathing()
                    }
                }
            })
        }
        squishAnimator = set
        set.start()
    }

    private fun playSubtlePeekWiggle() {
        val holder = petSpriteHolder ?: return
        wiggleAnimator?.cancel()
        val shift = if (currentMode == MODE_PEEK_RIGHT) -dpF(5f) else dpF(5f)
        val anim = ObjectAnimator.ofFloat(holder, View.TRANSLATION_X, 0f, shift, 0f, shift * 0.55f, 0f).apply {
            duration = 460L
            interpolator = AccelerateDecelerateInterpolator()
        }
        wiggleAnimator = anim
        anim.start()
    }

    private fun spawnHeartPop() {
        val heart = heartPopView ?: return
        heartAnimator?.cancel()
        heart.visibility = View.VISIBLE
        heart.alpha = 0f
        heart.scaleX = 0.5f
        heart.scaleY = 0.5f
        heart.translationY = dpF(18f)
        heart.rotation = -8f

        val alphaAnim = ObjectAnimator.ofFloat(heart, View.ALPHA, 0f, 1f, 1f, 0f)
        val scaleXAnim = ObjectAnimator.ofFloat(heart, View.SCALE_X, 0.5f, 1.25f, 1.05f, 0.9f)
        val scaleYAnim = ObjectAnimator.ofFloat(heart, View.SCALE_Y, 0.5f, 1.25f, 1.05f, 0.9f)
        val moveYAnim = ObjectAnimator.ofFloat(heart, View.TRANSLATION_Y, dpF(18f), dpF(4f), -dpF(5f))
        val rotAnim = ObjectAnimator.ofFloat(heart, View.ROTATION, -8f, 9f, -4f)

        val set = AnimatorSet().apply {
            playTogether(alphaAnim, scaleXAnim, scaleYAnim, moveYAnim, rotAnim)
            duration = 780L
            interpolator = DecelerateInterpolator()
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    heart.visibility = View.INVISIBLE
                    heart.alpha = 0f
                }
            })
        }
        heartAnimator = set
        set.start()
    }

    private fun startDotPulse() {
        val dot = proactiveDot ?: return
        dotPulseAnimator?.cancel()
        val anim = ObjectAnimator.ofPropertyValuesHolder(
            dot,
            PropertyValuesHolder.ofFloat(View.SCALE_X, 0.85f, 1.22f),
            PropertyValuesHolder.ofFloat(View.SCALE_Y, 0.85f, 1.22f),
            PropertyValuesHolder.ofFloat(View.ALPHA, 0.65f, 1f)
        ).apply {
            duration = 820L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = AccelerateDecelerateInterpolator()
        }
        dotPulseAnimator = anim
        anim.start()
    }

    private fun stopDotPulse() {
        dotPulseAnimator?.cancel()
        dotPulseAnimator = null
        proactiveDot?.apply {
            scaleX = 1f
            scaleY = 1f
            alpha = 1f
        }
    }

    private fun cancelAllAnimations() {
        breathingAnimator?.cancel()
        breathingAnimator = null
        snapAnimator?.cancel()
        snapAnimator = null
        squishAnimator?.cancel()
        squishAnimator = null
        dotPulseAnimator?.cancel()
        dotPulseAnimator = null
        heartAnimator?.cancel()
        heartAnimator = null
        wiggleAnimator?.cancel()
        wiggleAnimator = null
        petSpriteHolder?.animate()?.cancel()
        bubbleCard?.animate()?.cancel()
        bubbleText?.animate()?.cancel()
        composerPanel?.animate()?.cancel()
        menuCard?.animate()?.cancel()
    }

    // -------------------------------------------------------------------------
    // Window 2: Speech bubble view
    // -------------------------------------------------------------------------

    private fun ensureBubbleViewCreated() {
        if (bubbleRoot != null) return

        val shadowPadH = dp(10)
        val shadowPadTop = dp(8)
        val shadowPadBottom = dp(14)

        val root = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            setPadding(shadowPadH, shadowPadTop, shadowPadH, shadowPadBottom)
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(20f)
                setColor(Color.parseColor("#F7FFFBF7"))
                setStroke(dp(1), Color.parseColor("#F2DFCE"))
            }
            elevation = dpF(10f)
            setPadding(dp(14), dp(10), dp(10), dp(10))
            isClickable = true
            isFocusable = false
        }

        val tag = TextView(this).apply {
            text = "悄悄关心"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
            setTextColor(Color.parseColor("#C26D1F"))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
            setPadding(dp(7), dp(2), dp(7), dp(2))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(999f)
                setColor(Color.parseColor("#FFF0DC"))
            }
            visibility = View.GONE
        }
        card.addView(
            tag,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(5)
            }
        )

        val bodyRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
        }

        val textView = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setTextColor(Color.parseColor("#3E261C"))
            setLineSpacing(dpF(3f), 1.0f)
            maxWidth = dp(194)
            maxLines = 8
            ellipsize = TextUtils.TruncateAt.END
        }
        bodyRow.addView(
            textView,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        val closeHit = FrameLayout(this).apply {
            isClickable = true
            isFocusable = false
        }
        val closeDot = TextView(this).apply {
            text = "×"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTextColor(Color.parseColor("#9B7E70"))
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            includeFontPadding = false
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#F3E7DD"))
            }
        }
        closeHit.addView(closeDot, FrameLayout.LayoutParams(dp(19), dp(19), Gravity.CENTER))
        bodyRow.addView(
            closeHit,
            LinearLayout.LayoutParams(dp(24), dp(24)).apply {
                marginStart = dp(6)
                topMargin = -dp(2)
            }
        )

        card.addView(
            bodyRow,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        card.setOnClickListener {
            if (isBubbleThinking) return@setOnClickListener
            cancelBubbleAutoHide()
            if (isCurrentBubbleProactive) {
                proactiveBubbleAcknowledged = true
                resetIgnoredStreakAsync()
            }
            if (!isComposerAttached) {
                showComposer()
            }
        }

        closeHit.setOnClickListener {
            if (isCurrentBubbleProactive && !proactiveBubbleAcknowledged) {
                proactiveBubbleAcknowledged = true
                incrementIgnoredStreakAsync()
            }
            hideBubble()
        }

        root.addView(
            card,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
            )
        )

        bubbleRoot = root
        bubbleCard = card
        proactiveTag = tag
        bubbleText = textView
        bubbleCloseHit = closeHit
        bubbleParams = createOverlayParams(
            width = WindowManager.LayoutParams.WRAP_CONTENT,
            height = WindowManager.LayoutParams.WRAP_CONTENT,
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            gravity = Gravity.TOP or Gravity.START
        )
    }

    private fun showThinkingBubble(label: String? = null) {
        if (!isPetAttached || !Settings.canDrawOverlays(this) || isDestroyedService) return
        ensureBubbleViewCreated()
        cancelBubbleAutoHide()

        val wasAttached = isBubbleAttached
        isBubbleThinking = true
        isCurrentBubbleProactive = false
        proactiveBubbleAcknowledged = false
        thinkingBaseLabel = label?.takeIf { it.isNotBlank() }

        proactiveTag?.visibility = View.GONE
        bubbleCloseHit?.visibility = View.GONE
        bubbleCard?.setPadding(dp(14), dp(8), dp(14), dp(8))
        bubbleText?.setTextColor(Color.parseColor("#7D5E4F"))
        renderThinkingDots()
        attachOrUpdateBubble(animateIn = !wasAttached)
        startThinkingDotsLoop()
        scheduleThinkingTimeout()
    }

    private fun showReplyBubble(content: String, isProactive: Boolean) {
        val clean = content.trim()
        if (clean.isEmpty() || !isPetAttached || !Settings.canDrawOverlays(this) || isDestroyedService) return
        ensureBubbleViewCreated()
        stopThinkingDotsLoop()
        cancelBubbleAutoHide()

        val wasAttached = isBubbleAttached
        isBubbleThinking = false
        isCurrentBubbleProactive = isProactive
        proactiveBubbleAcknowledged = false

        proactiveTag?.visibility = if (isProactive) View.VISIBLE else View.GONE
        bubbleCloseHit?.visibility = View.VISIBLE
        bubbleCard?.setPadding(dp(14), dp(10), dp(10), dp(10))
        bubbleText?.apply {
            animate().cancel()
            alpha = 1f
            setTextColor(Color.parseColor("#3E261C"))
            text = clean
        }

        attachOrUpdateBubble(animateIn = !wasAttached)
        scheduleBubbleAutoHide(if (isProactive) BUBBLE_PROACTIVE_MS else BUBBLE_NORMAL_MS)
    }

    private fun attachOrUpdateBubble(animateIn: Boolean) {
        val root = bubbleRoot ?: return
        val card = bubbleCard ?: return
        val params = bubbleParams ?: return

        computeBubblePosition(root, params)
        if (!isBubbleAttached) {
            val added = runCatching { windowManager.addView(root, params) }.isSuccess
            if (!added) return
            isBubbleAttached = true
        } else {
            runCatching { windowManager.updateViewLayout(root, params) }
        }

        root.post {
            if (isBubbleAttached && !isDestroyedService) {
                repositionBubble()
            }
        }

        card.animate().cancel()
        if (animateIn) {
            card.alpha = 0f
            card.scaleX = 0.88f
            card.scaleY = 0.88f
            card.translationY = dpF(6f)
            card.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .translationY(0f)
                .setDuration(180L)
                .setInterpolator(OvershootInterpolator(1.08f))
                .start()
        } else {
            card.alpha = 1f
            card.scaleX = 1f
            card.scaleY = 1f
            card.translationY = 0f
        }
    }

    private fun repositionBubble() {
        val root = bubbleRoot ?: return
        val params = bubbleParams ?: return
        if (!isBubbleAttached || !isPetAttached || isDestroyedService) return
        computeBubblePosition(root, params)
        runCatching { windowManager.updateViewLayout(root, params) }
    }

    private fun computeBubblePosition(root: View, params: WindowManager.LayoutParams) {
        val p = petParams ?: return
        val maxRootW = dp(268).coerceAtMost((screenW - dp(8)).coerceAtLeast(dp(120)))
        root.measure(
            View.MeasureSpec.makeMeasureSpec(maxRootW, View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val bw = root.measuredWidth.coerceAtLeast(dp(64))
        val bh = root.measuredHeight.coerceAtLeast(dp(44))

        val padH = dp(10)
        val petCenterX = p.x + p.width / 2
        val minX = dp(12) - padH
        val maxX = (screenW - bw - dp(12) + padH).coerceAtLeast(minX)
        params.x = (petCenterX - bw / 2).coerceIn(minX, maxX)

        val aboveY = p.y - bh + dp(12)
        val belowY = p.y + p.height - dp(4)
        val topLimit = statusBarH - dp(4)
        val bottomLimit = (screenH - navBarH - bh + dp(8)).coerceAtLeast(topLimit)
        params.y = if (aboveY >= topLimit) aboveY else belowY.coerceIn(topLimit, bottomLimit)
    }

    private fun hideBubble() {
        stopThinkingDotsLoop()
        cancelBubbleAutoHide()
        isBubbleThinking = false
        isCurrentBubbleProactive = false
        proactiveBubbleAcknowledged = false
        bubbleCard?.animate()?.cancel()
        val root = bubbleRoot
        if (isBubbleAttached && root != null) {
            runCatching { windowManager.removeView(root) }
        }
        isBubbleAttached = false
    }

    private fun startThinkingDotsLoop() {
        stopThinkingDotsLoop()
        val r = object : Runnable {
            override fun run() {
                if (!isBubbleAttached || !isBubbleThinking || isDestroyedService) return
                thinkingDotStep = (thinkingDotStep + 1) % 3
                renderThinkingDots()
                mainHandler.postDelayed(this, 360L)
            }
        }
        thinkingDotsRunnable = r
        mainHandler.postDelayed(r, 360L)
    }

    private fun renderThinkingDots() {
        val text = bubbleText ?: return
        val dots = when (thinkingDotStep) {
            0 -> "·"
            1 -> "··"
            else -> "···"
        }
        val base = thinkingBaseLabel
        text.text = if (base != null) "… $base$dots" else dots
        val targetAlpha = if (thinkingDotStep == 1) 0.65f else 1f
        text.animate().cancel()
        text.animate().alpha(targetAlpha).setDuration(260L).start()
    }

    private fun stopThinkingDotsLoop() {
        thinkingDotsRunnable?.let { mainHandler.removeCallbacks(it) }
        thinkingDotsRunnable = null
        bubbleText?.animate()?.cancel()
        bubbleText?.alpha = 1f
    }

    private fun scheduleBubbleAutoHide(delayMs: Long) {
        cancelBubbleAutoHide()
        val r = Runnable {
            bubbleHideRunnable = null
            if (isBubbleAttached && !isBubbleThinking && !isDestroyedService) {
                hideBubble()
            }
        }
        bubbleHideRunnable = r
        mainHandler.postDelayed(r, delayMs)
    }

    private fun scheduleThinkingTimeout() {
        cancelBubbleAutoHide()
        val r = Runnable {
            bubbleHideRunnable = null
            if (isBubbleAttached && isBubbleThinking && !isDestroyedService) {
                isThinking = false
                updatePetSprite()
                hideBubble()
            }
        }
        bubbleHideRunnable = r
        mainHandler.postDelayed(r, 35_000L)
    }

    private fun cancelBubbleAutoHide() {
        bubbleHideRunnable?.let { mainHandler.removeCallbacks(it) }
        bubbleHideRunnable = null
    }

    private fun incrementIgnoredStreakAsync() {
        serviceScope.launch(Dispatchers.IO + NonCancellable) {
            runCatching {
                val (streak, _, _) = runtime.repo.getProactiveMeta()
                runtime.repo.setIgnoredStreak(streak + 1)
            }
        }
    }

    private fun resetIgnoredStreakAsync() {
        serviceScope.launch(Dispatchers.IO + NonCancellable) {
            runCatching {
                runtime.repo.setIgnoredStreak(0)
            }
        }
    }

    // -------------------------------------------------------------------------
    // Window 3: Floating quick-chat composer
    // -------------------------------------------------------------------------

    private fun ensureComposerViewCreated() {
        if (composerRoot != null) return

        val root = DismissibleFrameLayout(
            context = this,
            onBack = { hideComposer(fromOutside = false) },
            onOutside = {
                if (SystemClock.uptimeMillis() - composerShownAtMs > 180L) {
                    hideComposer(fromOutside = true)
                }
            }
        ).apply {
            clipChildren = false
            clipToPadding = false
            setPadding(dp(12), dp(8), dp(12), dp(12))
        }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            clipToPadding = false
        }

        // Quick-reply demo chip row
        val chipScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            clipToPadding = false
        }
        val chipRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        QUICK_CHIPS.forEachIndexed { idx, label ->
            val chip = TextView(this).apply {
                text = label
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setTextColor(Color.parseColor("#5C3B2E"))
                setTypeface(typeface, Typeface.BOLD)
                includeFontPadding = false
                maxLines = 1
                setPadding(dp(12), dp(6), dp(12), dp(6))
                elevation = dpF(3f)
                background = makePillStateDrawable(
                    normalColor = Color.parseColor("#F5FFFBF7"),
                    pressedColor = Color.parseColor("#FFEAD6"),
                    strokeColor = Color.parseColor("#EED4BE"),
                    radiusPx = dpF(999f)
                )
                setOnClickListener { submitComposerText(label) }
            }
            chipRow.addView(
                chip,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (idx > 0) marginStart = dp(8)
                }
            )
        }
        chipScroll.addView(chipRow)
        panel.addView(
            chipScroll,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(8)
            }
        )

        // Main bottom pill bar
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            elevation = dpF(14f)
            setPadding(dp(8), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(24f)
                setColor(Color.parseColor("#FCFFFBF7"))
                setStroke(dp(1), Color.parseColor("#F0D9C6"))
            }
        }

        val homeBtn = TextView(this).apply {
            text = "🏠 小屋"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor("#7A4F38"))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
            maxLines = 1
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(9), dp(10), dp(9))
            background = makePillStateDrawable(
                normalColor = Color.parseColor("#FDEEE0"),
                pressedColor = Color.parseColor("#F9DEC6"),
                strokeColor = Color.parseColor("#F4D6BC"),
                radiusPx = dpF(18f)
            )
            setOnClickListener {
                hideComposer(fromOutside = false)
                openMainActivity()
            }
        }
        pill.addView(
            homeBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        val edit = ComposerEditText(this) { hideComposer(fromOutside = false) }.apply {
            hint = "说点什么…"
            setHintTextColor(Color.parseColor("#B29484"))
            setTextColor(Color.parseColor("#3B241A"))
            highlightColor = Color.parseColor("#44FF9B3D")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            background = null
            isSingleLine = true
            maxLines = 1
            imeOptions = EditorInfo.IME_ACTION_SEND or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(InputFilter.LengthFilter(300))
            setPadding(dp(10), dp(8), dp(10), dp(8))
            isFocusable = true
            isFocusableInTouchMode = true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                textCursorDrawable = GradientDrawable().apply {
                    setSize(dp(2), dp(18))
                    setColor(Color.parseColor("#F57C2B"))
                }
            }
            setOnEditorActionListener { _, actionId, event ->
                val isSend = actionId == EditorInfo.IME_ACTION_SEND ||
                    (event != null && event.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN)
                if (isSend) {
                    submitComposerText(text?.toString().orEmpty())
                    true
                } else {
                    false
                }
            }
        }
        pill.addView(
            edit,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )

        val sendBtn = TextView(this).apply {
            text = "发送"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setTextColor(Color.WHITE)
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
            maxLines = 1
            gravity = Gravity.CENTER
            elevation = dpF(2f)
            setPadding(dp(16), dp(9), dp(16), dp(9))
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.parseColor("#FF9B3D"), Color.parseColor("#F56D28"))
            ).apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(18f)
            }
            setOnClickListener {
                submitComposerText(edit.text?.toString().orEmpty())
            }
        }
        pill.addView(
            sendBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginStart = dp(4)
            }
        )

        panel.addView(
            pill,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        root.addView(
            panel,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
            )
        )

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            @Suppress("DEPRECATION")
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
                WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                fitInsetsTypes = WindowInsets.Type.ime() or WindowInsets.Type.navigationBars()
                isFitInsetsIgnoringVisibility = false
            }
        }

        composerRoot = root
        composerPanel = panel
        composerEditText = edit
        composerParams = params
    }

    private fun showComposer() {
        if (isComposerAttached || !Settings.canDrawOverlays(this) || isDestroyedService) return
        hideActionMenu()
        ensureComposerViewCreated()

        val root = composerRoot ?: return
        val panel = composerPanel ?: return
        val edit = composerEditText ?: return
        val params = composerParams ?: return

        val added = runCatching { windowManager.addView(root, params) }.isSuccess
        if (!added) return
        isComposerAttached = true
        composerShownAtMs = SystemClock.uptimeMillis()

        panel.animate().cancel()
        panel.alpha = 0f
        panel.translationY = dpF(20f)
        panel.animate()
            .alpha(1f)
            .translationY(0f)
            .setDuration(170L)
            .setInterpolator(DecelerateInterpolator())
            .start()

        edit.requestFocus()
        edit.setSelection(edit.text?.length ?: 0)
        edit.postDelayed({
            if (isComposerAttached && !isDestroyedService) {
                edit.requestFocus()
                val imm = getSystemService(InputMethodManager::class.java)
                imm?.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT)
            }
        }, 70L)
    }

    private fun hideComposer(fromOutside: Boolean) {
        if (!isComposerAttached) return
        if (fromOutside) {
            composerHiddenByOutsideAtMs = SystemClock.uptimeMillis()
        }
        composerPanel?.animate()?.cancel()
        composerEditText?.let { edit ->
            val imm = getSystemService(InputMethodManager::class.java)
            imm?.hideSoftInputFromWindow(edit.windowToken, 0)
            edit.clearFocus()
        }
        composerRoot?.let { root ->
            runCatching { windowManager.removeView(root) }
        }
        isComposerAttached = false
    }

    private fun submitComposerText(raw: String) {
        val text = raw.trim()
        if (text.isEmpty()) {
            composerPanel?.let { panel ->
                ObjectAnimator.ofFloat(panel, View.TRANSLATION_X, 0f, -dpF(5f), dpF(5f), -dpF(3f), 0f)
                    .setDuration(220L)
                    .start()
            }
            return
        }

        proactiveBubbleAcknowledged = true
        pendingSilentProactiveText = null
        setProactiveDotVisible(false)

        composerEditText?.setText("")
        hideComposer(fromOutside = false)

        if (isPeeking()) {
            hopOutFromPeek(revealPending = false)
        }

        showThinkingBubble(null)
        runtime.orchestrator.handleUserMessage(text, "overlay")
    }

    // -------------------------------------------------------------------------
    // Mini action menu (long-press pill)
    // -------------------------------------------------------------------------

    private fun ensureActionMenuCreated() {
        if (menuRoot != null) return

        val root = DismissibleFrameLayout(
            context = this,
            onBack = { hideActionMenu() },
            onOutside = {
                if (SystemClock.uptimeMillis() - menuShownAtMs > 180L) {
                    hideActionMenu()
                }
            }
        ).apply {
            clipChildren = false
            clipToPadding = false
            setPadding(dp(10), dp(8), dp(10), dp(12))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            elevation = dpF(12f)
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(22f)
                setColor(Color.parseColor("#FAFFFBF7"))
                setStroke(dp(1), Color.parseColor("#F0D9C6"))
            }
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val homeBtn = makeMenuPill("🏠 回小屋", "#4B3024", "#F8EFE7", "#F2DEC9") {
            hideActionMenu()
            openMainActivity()
        }
        val timerBtn = makeMenuPill("⏱ 专注25m", "#4B3024", "#F8EFE7", "#F2DEC9") {
            hideActionMenu()
            if (currentTimer.active) {
                runtime.controlTimer("stop", currentTimer.activity, 25)
            } else {
                runtime.controlTimer("start", "focus", 25)
            }
        }
        val peekBtn = makeMenuPill("🙈 贴边", "#4B3024", "#F8EFE7", "#F2DEC9") {
            hideActionMenu()
            if (isPeeking()) {
                hopOutFromPeek(revealPending = true)
            } else {
                snapToNearestEdge()
            }
        }
        val closeBtn = makeMenuPill("✕ 关闭", "#C94A4A", "#FDECEC", "#FAD6D6") {
            hideActionMenu()
            stopSelf()
        }

        listOf(homeBtn, timerBtn, peekBtn, closeBtn).forEachIndexed { idx, btn ->
            btnRow.addView(
                btn,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (idx > 0) marginStart = dp(5)
                }
            )
        }

        val scroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(btnRow)
        }
        card.addView(
            scroll,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )

        root.addView(
            card,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
            )
        )

        menuRoot = root
        menuCard = card
        menuTimerBtn = timerBtn
        menuPeekBtn = peekBtn
        menuParams = createOverlayParams(
            width = WindowManager.LayoutParams.WRAP_CONTENT,
            height = WindowManager.LayoutParams.WRAP_CONTENT,
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            gravity = Gravity.TOP or Gravity.START
        )
    }

    private fun makeMenuPill(
        label: String,
        textColorHex: String,
        bgHex: String,
        pressedHex: String,
        onClick: () -> Unit
    ): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor(textColorHex))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
            maxLines = 1
            gravity = Gravity.CENTER
            setPadding(dp(8), dp(7), dp(8), dp(7))
            background = makePillStateDrawable(
                normalColor = Color.parseColor(bgHex),
                pressedColor = Color.parseColor(pressedHex),
                strokeColor = Color.TRANSPARENT,
                radiusPx = dpF(16f)
            )
            setOnClickListener { onClick() }
        }
    }

    private fun refreshMenuButtons() {
        menuTimerBtn?.text = if (currentTimer.active) "⏹ 停计时" else "⏱ 专注25m"
        menuPeekBtn?.text = if (isPeeking()) "👀 探出" else "🙈 贴边"
    }

    private fun showActionMenu() {
        if (!isPetAttached || !Settings.canDrawOverlays(this) || isDestroyedService) return
        hideComposer(fromOutside = false)
        ensureActionMenuCreated()
        refreshMenuButtons()

        val root = menuRoot ?: return
        val card = menuCard ?: return
        val params = menuParams ?: return

        computeMenuPosition(root, params)
        if (!isMenuAttached) {
            val added = runCatching { windowManager.addView(root, params) }.isSuccess
            if (!added) return
            isMenuAttached = true
        } else {
            runCatching { windowManager.updateViewLayout(root, params) }
        }
        menuShownAtMs = SystemClock.uptimeMillis()

        card.animate().cancel()
        card.alpha = 0f
        card.scaleX = 0.88f
        card.scaleY = 0.88f
        card.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(160L)
            .setInterpolator(OvershootInterpolator(1.1f))
            .start()
    }

    private fun repositionActionMenu() {
        val root = menuRoot ?: return
        val params = menuParams ?: return
        if (!isMenuAttached || !isPetAttached || isDestroyedService) return
        computeMenuPosition(root, params)
        runCatching { windowManager.updateViewLayout(root, params) }
    }

    private fun computeMenuPosition(root: View, params: WindowManager.LayoutParams) {
        val p = petParams ?: return
        val maxW = (screenW - dp(8)).coerceAtLeast(dp(200))
        root.measure(
            View.MeasureSpec.makeMeasureSpec(maxW, View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val mw = root.measuredWidth.coerceAtMost(maxW)
        val mh = root.measuredHeight.coerceAtLeast(dp(48))

        val padH = dp(10)
        val petCenterX = p.x + p.width / 2
        val minX = dp(8) - padH
        val maxX = (screenW - mw - dp(8) + padH).coerceAtLeast(minX)
        params.x = (petCenterX - mw / 2).coerceIn(minX, maxX)

        val aboveY = p.y - mh + dp(6)
        val belowY = p.y + p.height - dp(2)
        val topLimit = statusBarH - dp(4)
        val bottomLimit = (screenH - navBarH - mh + dp(6)).coerceAtLeast(topLimit)
        params.y = if (aboveY >= topLimit && !isBubbleAttached) {
            aboveY
        } else if (belowY <= bottomLimit) {
            belowY
        } else {
            aboveY.coerceIn(topLimit, bottomLimit)
        }
    }

    private fun hideActionMenu() {
        if (!isMenuAttached) return
        menuCard?.animate()?.cancel()
        menuRoot?.let { root ->
            runCatching { windowManager.removeView(root) }
        }
        isMenuAttached = false
    }

    // -------------------------------------------------------------------------
    // AgentEventBus synchronization
    // -------------------------------------------------------------------------

    private fun handleBusEvent(event: Map<String, Any?>) {
        when (event["type"] as? String ?: return) {
            "agent_status" -> {
                val phase = event["phase"] as? String ?: return
                val detail = event["detail"] as? String ?: ""
                val toolName = event["toolName"] as? String
                when (phase) {
                    "perceiving", "retrieving", "thinking", "tool_calling" -> {
                        if (!isThinking) {
                            isThinking = true
                            updatePetSprite()
                        }
                        val label = if (phase == "tool_calling" || detail.contains("tool_calling")) {
                            shortToolLabel(toolName)
                        } else {
                            null
                        }
                        showThinkingBubble(label)
                    }
                    "idle" -> {
                        if (isThinking) {
                            isThinking = false
                            updatePetSprite()
                        }
                        if (isBubbleAttached && isBubbleThinking) {
                            hideBubble()
                        }
                    }
                }
            }

            "affect_updated" -> {
                val affect = event["affect"] as? AffectDto ?: return
                if (affect.mood.isNotBlank() && affect.mood != currentMood) {
                    currentMood = affect.mood
                    updatePetSprite()
                    updateNotification(force = true)
                }
            }

            "room_updated" -> {
                val room = event["room"] as? RoomDto ?: return
                val outfitChanged = room.outfit != currentOutfit
                val timerStateChanged = room.timer.active != currentTimer.active ||
                    room.timer.paused != currentTimer.paused
                currentOutfit = room.outfit
                currentTimer = room.timer
                if (outfitChanged) updatePetSprite(force = true)
                updateTimerBadge()
                if (isMenuAttached) refreshMenuButtons()
                updateNotification(force = timerStateChanged)
            }

            "timer_tick" -> {
                val timer = event["timer"] as? TimerDto ?: return
                val stateChanged = timer.active != currentTimer.active ||
                    timer.paused != currentTimer.paused
                currentTimer = timer
                updateTimerBadge()
                if (stateChanged && isMenuAttached) refreshMenuButtons()
                updateNotification(force = stateChanged)
            }

            "message_added" -> {
                val msg = event["message"] as? MessageDto ?: return
                if (msg.role == "user") {
                    proactiveBubbleAcknowledged = true
                    pendingSilentProactiveText = null
                    setProactiveDotVisible(false)
                    return
                }
                if (msg.role != "assistant") return

                isThinking = false
                if (!msg.mood.isNullOrBlank() && msg.mood != currentMood) {
                    currentMood = msg.mood
                    updateNotification(force = true)
                }
                updatePetSprite()

                if (msg.source == "proactive") {
                    val badgeSummary = msg.badges
                        .firstOrNull { it.tool == "proactive_engine" }
                        ?.summary
                        .orEmpty()
                    val mode = if (badgeSummary.contains("PEEK_SILENT")) "PEEK_SILENT" else "BUBBLE_SOFT"
                    deliverProactiveToOverlay(
                        deliveryId = msg.id,
                        content = msg.content,
                        mood = msg.mood,
                        deliveryMode = mode,
                        fromFiredEvent = false
                    )
                } else {
                    showReplyBubble(msg.content, isProactive = false)
                }
            }

            "proactive_fired" -> {
                val eval = event["eval"] as? ProactiveEvalDto ?: return
                if (!eval.triggered) return
                val msg = event["message"] as? MessageDto
                val content = msg?.content ?: eval.generatedText ?: return
                val deliveryId = msg?.id ?: eval.id
                deliverProactiveToOverlay(
                    deliveryId = deliveryId,
                    content = content,
                    mood = msg?.mood,
                    deliveryMode = eval.deliveryMode,
                    fromFiredEvent = true
                )
            }

            "sync_progress" -> {
                if (event["done"] == true) {
                    val persona = event["persona"] as? PersonaDto ?: return
                    if (persona.name.isNotBlank() && persona.name != personaName) {
                        personaName = persona.name
                        updateNotification(force = true)
                    }
                }
            }

            "snapshot" -> {
                val snap = event["data"] as? AppSnapshotDto ?: return
                personaName = snap.persona.name.ifBlank { personaName }
                currentMood = snap.affect.mood.ifBlank { currentMood }
                currentOutfit = snap.room.outfit.ifBlank { currentOutfit }
                currentTimer = snap.room.timer
                updatePetSprite(force = true)
                updateTimerBadge()
                if (isMenuAttached) refreshMenuButtons()
                updateNotification(force = true)
            }
        }
    }

    private fun deliverProactiveToOverlay(
        deliveryId: String,
        content: String,
        mood: String?,
        deliveryMode: String,
        fromFiredEvent: Boolean
    ) {
        if (fromFiredEvent && lastBuzzedProactiveId != deliveryId) {
            lastBuzzedProactiveId = deliveryId
            performGentleHaptic()
        }
        if (deliveryId == lastDeliveredProactiveId) return
        lastDeliveredProactiveId = deliveryId

        if (!mood.isNullOrBlank()) {
            currentMood = mood
        }

        if (deliveryMode == "PEEK_SILENT") {
            pendingSilentProactiveText = content
            setProactiveDotVisible(true)
            updatePetSprite()
            playSubtlePeekWiggle()
        } else {
            pendingSilentProactiveText = null
            setProactiveDotVisible(false)
            if (isPeeking()) {
                hopOutFromPeek(revealPending = false)
            } else {
                updatePetSprite()
                playSquishBounce()
            }
            showReplyBubble(content, isProactive = true)
        }
    }

    private fun shortToolLabel(toolName: String?): String = when (toolName) {
        "save_memory" -> "记住中"
        "recall_memories" -> "回忆中"
        "track_open_loop", "resolve_open_loop" -> "记小本本"
        "control_companion_timer" -> "调计时器"
        "set_mood_and_expression" -> "感应中"
        "change_room_scene" -> "换氛围中"
        "write_journal_entry" -> "写手账中"
        "suggest_quick_replies" -> "想回复中"
        else -> "处理中"
    }

    // -------------------------------------------------------------------------
    // Utilities & custom overlay helper views
    // -------------------------------------------------------------------------

    private fun createOverlayParams(
        width: Int,
        height: Int,
        flags: Int,
        gravity: Int
    ): WindowManager.LayoutParams {
        return WindowManager.LayoutParams(
            width,
            height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            flags,
            PixelFormat.TRANSLUCENT
        ).apply {
            this.gravity = gravity
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                fitInsetsTypes = 0
            }
        }
    }

    private fun refreshScreenMetrics() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val metrics = windowManager.currentWindowMetrics
            screenW = metrics.bounds.width().coerceAtLeast(1)
            screenH = metrics.bounds.height().coerceAtLeast(1)
            val topInsets = metrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.statusBars() or WindowInsets.Type.displayCutout()
            )
            val bottomInsets = metrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.navigationBars()
            )
            statusBarH = topInsets.top.coerceAtLeast(dp(24))
            navBarH = bottomInsets.bottom.coerceAtLeast(dp(16))
        } else {
            @Suppress("DEPRECATION")
            val dm = DisplayMetrics().also { windowManager.defaultDisplay?.getRealMetrics(it) }
            screenW = dm.widthPixels.coerceAtLeast(1)
            screenH = dm.heightPixels.coerceAtLeast(1)
            statusBarH = getLegacyBarHeight("status_bar_height", dp(28))
            navBarH = getLegacyBarHeight("navigation_bar_height", dp(24))
        }
    }

    @SuppressLint("DiscouragedApi", "InternalInsetResource")
    private fun getLegacyBarHeight(name: String, fallback: Int): Int {
        val id = resources.getIdentifier(name, "dimen", "android")
        return if (id > 0) resources.getDimensionPixelSize(id).coerceAtLeast(fallback) else fallback
    }

    private fun openMainActivity() {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        }
        runCatching { startActivity(intent) }
    }

    private fun performGentleHaptic() {
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return
            if (!vibrator.hasVibrator()) return
            val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
            } else {
                VibrationEffect.createOneShot(18L, 70)
            }
            vibrator.vibrate(effect)
        }
    }

    private fun makePillStateDrawable(
        normalColor: Int,
        pressedColor: Int,
        strokeColor: Int,
        radiusPx: Float
    ): StateListDrawable {
        val pressed = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(pressedColor)
            if (strokeColor != Color.TRANSPARENT) setStroke(dp(1), strokeColor)
        }
        val normal = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(normalColor)
            if (strokeColor != Color.TRANSPARENT) setStroke(dp(1), strokeColor)
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressed)
            addState(intArrayOf(), normal)
        }
    }

    private fun formatSeconds(totalSec: Int): String {
        val safe = totalSec.coerceAtLeast(0)
        return String.format(Locale.US, "%02d:%02d", safe / 60, safe % 60)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun dp(value: Float): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun dpF(value: Float): Float = value * resources.displayMetrics.density

    private class DismissibleFrameLayout(
        context: Context,
        private val onBack: () -> Unit,
        private val onOutside: () -> Unit
    ) : FrameLayout(context) {
        override fun dispatchKeyEvent(event: KeyEvent): Boolean {
            if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                if (event.action == KeyEvent.ACTION_UP) onBack()
                return true
            }
            return super.dispatchKeyEvent(event)
        }

        override fun dispatchKeyEventPreIme(event: KeyEvent): Boolean {
            if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                if (event.action == KeyEvent.ACTION_UP) onBack()
                return true
            }
            return super.dispatchKeyEventPreIme(event)
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (event.action == MotionEvent.ACTION_OUTSIDE) {
                onOutside()
                return true
            }
            return super.onTouchEvent(event)
        }
    }

    private class ComposerEditText(
        context: Context,
        private val onBack: () -> Unit
    ) : EditText(context) {
        override fun onKeyPreIme(keyCode: Int, event: KeyEvent): Boolean {
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                if (event.action == KeyEvent.ACTION_UP) onBack()
                return true
            }
            return super.onKeyPreIme(keyCode, event)
        }
    }

    /** Clean, crash-free fallback badge drawn if sprite PNG assets are missing. */
    private class MochiFallbackDrawable : Drawable() {
        private val earPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#F7DFC7") }
        private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#FFF5EA") }
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#EAB88F")
            style = Paint.Style.STROKE
        }
        private val blushPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#66FF8FA3") }
        private val eyePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#4B2E22") }
        private val smilePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#4B2E22")
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        private val smileRect = RectF()

        override fun draw(canvas: Canvas) {
            val w = bounds.width().toFloat()
            val h = bounds.height().toFloat()
            if (w <= 0f || h <= 0f) return
            val size = minOf(w, h)
            val cx = bounds.exactCenterX()
            val cy = bounds.exactCenterY() + size * 0.04f
            val r = size * 0.36f
            strokePaint.strokeWidth = (size * 0.032f).coerceAtLeast(2f)

            val earR = r * 0.34f
            val earOffsetX = r * 0.68f
            val earY = cy - r * 0.72f
            canvas.drawCircle(cx - earOffsetX, earY, earR, earPaint)
            canvas.drawCircle(cx - earOffsetX, earY, earR, strokePaint)
            canvas.drawCircle(cx + earOffsetX, earY, earR, earPaint)
            canvas.drawCircle(cx + earOffsetX, earY, earR, strokePaint)

            canvas.drawCircle(cx, cy, r, bodyPaint)
            canvas.drawCircle(cx, cy, r, strokePaint)

            val eyeX = r * 0.34f
            val eyeY = cy - r * 0.05f
            canvas.drawCircle(cx - eyeX, eyeY, r * 0.09f, eyePaint)
            canvas.drawCircle(cx + eyeX, eyeY, r * 0.09f, eyePaint)

            canvas.drawCircle(cx - r * 0.50f, cy + r * 0.14f, r * 0.13f, blushPaint)
            canvas.drawCircle(cx + r * 0.50f, cy + r * 0.14f, r * 0.13f, blushPaint)

            smileRect.set(cx - r * 0.16f, cy + r * 0.02f, cx + r * 0.16f, cy + r * 0.28f)
            smilePaint.strokeWidth = (r * 0.075f).coerceAtLeast(1.5f)
            canvas.drawArc(smileRect, 18f, 144f, false, smilePaint)
        }

        override fun setAlpha(alpha: Int) {
            bodyPaint.alpha = alpha
            earPaint.alpha = alpha
            strokePaint.alpha = alpha
            eyePaint.alpha = alpha
            smilePaint.alpha = alpha
            blushPaint.alpha = (alpha * 0.4f).roundToInt()
        }

        override fun setColorFilter(colorFilter: ColorFilter?) {
            bodyPaint.colorFilter = colorFilter
            earPaint.colorFilter = colorFilter
            strokePaint.colorFilter = colorFilter
            eyePaint.colorFilter = colorFilter
            smilePaint.colorFilter = colorFilter
            blushPaint.colorFilter = colorFilter
        }

        @Deprecated("Deprecated in Java")
        override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }

    companion object {
        const val ACTION_START = "com.mochi.agent.overlay.START"
        const val ACTION_STOP = "com.mochi.agent.overlay.STOP"

        private const val NOTIF_ID = 1001
        private const val MODE_ACTIVE = "active"
        private const val MODE_PEEK_LEFT = "peek_left"
        private const val MODE_PEEK_RIGHT = "peek_right"
        private const val MODE_HIDDEN = "hidden"

        private const val DOUBLE_TAP_TIMEOUT_MS = 210L
        private const val LONG_PRESS_TIMEOUT_MS = 480L
        private const val BUBBLE_NORMAL_MS = 9_500L
        private const val BUBBLE_PROACTIVE_MS = 14_000L
        private const val HEARTBEAT_INTERVAL_MS = 15 * 60_000L
        private const val NOTIF_THROTTLE_MS = 950L

        private val VALID_MOODS = setOf("idle", "happy", "shy", "thinking", "sassy", "sleepy")
        private val QUICK_CHIPS = listOf("你个小傻子", "好累抱抱", "陪我专注25m")
    }
}

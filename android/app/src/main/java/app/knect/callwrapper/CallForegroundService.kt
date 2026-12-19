package app.knect.callwrapper

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class CallForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "knect_ongoing_calls"
        const val NOTIFICATION_ID = 41001

        const val ACTION_START_OR_UPDATE = "app.knect.callwrapper.action.START_OR_UPDATE"
        const val ACTION_TOGGLE_MUTE_FROM_NOTIF = "app.knect.callwrapper.action.TOGGLE_MUTE"
        const val ACTION_STOP = "app.knect.callwrapper.action.STOP"

        const val EXTRA_PAYLOAD_JSON = "payload_json"
        const val EXTRA_CALL_ID = "call_id"
        const val EXTRA_MUTED = "muted"

        @Volatile
        var currentCallId: String? = null
            private set

        @Volatile
        var currentMode: String = "audio"
            private set

        fun startOrUpdate(context: Context, payloadJson: String) {
            val intent = Intent(context, CallForegroundService::class.java).apply {
                action = ACTION_START_OR_UPDATE
                putExtra(EXTRA_PAYLOAD_JSON, payloadJson)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context, callId: String? = null) {
            val intent = Intent(context, CallForegroundService::class.java).apply {
                action = ACTION_STOP
                putExtra(EXTRA_CALL_ID, callId ?: "")
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
                context.stopService(Intent(context, CallForegroundService::class.java))
            }
        }
    }

    private data class ActiveCallState(
        var callId: String,
        var peerName: String,
        var mode: String,
        var statusLabel: String,
        var muted: Boolean,
        var connectedAtMs: Long,
    )

    private var activeCall: ActiveCallState? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var previousAudioMode: Int? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                val targetCallId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
                if (targetCallId.isEmpty() || activeCall?.callId == targetCallId) {
                    stopCallForeground()
                }
                return START_NOT_STICKY
            }

            ACTION_TOGGLE_MUTE_FROM_NOTIF -> {
                val state = activeCall
                if (state != null) {
                    state.muted = intent.getBooleanExtra(EXTRA_MUTED, !state.muted)
                    val notification = buildCallNotification(state)
                    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    nm.notify(NOTIFICATION_ID, notification)
                }
                return START_STICKY
            }

            ACTION_START_OR_UPDATE, null -> {
                val rawJson = intent?.getStringExtra(EXTRA_PAYLOAD_JSON)
                val parsed = parsePayload(rawJson)
                if (parsed != null) {
                    activeCall = parsed
                    currentCallId = parsed.callId
                    currentMode = parsed.mode
                    acquireLocks()
                    ensureCommunicationAudioMode()
                    val notification = buildCallNotification(parsed)
                    promoteForeground(notification, parsed.mode)
                } else {
                    val existing = activeCall
                    if (existing != null) {
                        promoteForeground(buildCallNotification(existing), existing.mode)
                    } else {
                        stopCallForeground()
                    }
                }
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseLocks()
        restoreAudioMode()
        currentCallId = null
        activeCall = null
        super.onDestroy()
    }

    private fun parsePayload(rawJson: String?): ActiveCallState? {
        if (rawJson.isNullOrBlank()) return null
        return try {
            val obj = JSONObject(rawJson)
            ActiveCallState(
                callId = obj.optString("callId", "active"),
                peerName = obj.optString("peerName", "Active Call"),
                mode = obj.optString("mode", "audio"),
                statusLabel = obj.optString("statusLabel", "Connected"),
                muted = obj.optBoolean("muted", false),
                connectedAtMs = obj.optLong("connectedAtMs", System.currentTimeMillis()),
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val existing = nm.getNotificationChannel(CHANNEL_ID)
        if (existing != null) return

        val channel = NotificationChannel(
            CHANNEL_ID,
            "Ongoing Calls",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Keeps active voice and video calls running when the app is minimized or the screen is locked."
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(channel)
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun resolveForegroundServiceTypes(mode: String): Int {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return 0
        }
        var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
            types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        if (mode == "video" && hasPermission(Manifest.permission.CAMERA)) {
            types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        return types
    }

    private fun promoteForeground(notification: Notification, mode: String) {
        val types = resolveForegroundServiceTypes(mode)
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, types)
        } catch (_: SecurityException) {
            // Fallback to mediaPlayback only if mic/camera permissions were revoked mid-call
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }
    }

    private fun buildCallNotification(state: ActiveCallState): Notification {
        val returnIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(MainActivity.EXTRA_CALL_ID, state.callId)
            putExtra(MainActivity.EXTRA_CALL_ACTION, "return")
        }
        val returnPendingIntent = PendingIntent.getActivity(
            this,
            101,
            returnIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val nextMuteAction = if (state.muted) "unmute" else "mute"
        val muteBroadcastIntent = Intent(this, CallNotificationActionReceiver::class.java).apply {
            action = CallNotificationActionReceiver.ACTION_NOTIFICATION_CONTROL
            putExtra(MainActivity.EXTRA_CALL_ID, state.callId)
            putExtra(MainActivity.EXTRA_CALL_ACTION, nextMuteAction)
            putExtra(EXTRA_MUTED, !state.muted)
        }
        val mutePendingIntent = PendingIntent.getBroadcast(
            this,
            102,
            muteBroadcastIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val endBroadcastIntent = Intent(this, CallNotificationActionReceiver::class.java).apply {
            action = CallNotificationActionReceiver.ACTION_NOTIFICATION_CONTROL
            putExtra(MainActivity.EXTRA_CALL_ID, state.callId)
            putExtra(MainActivity.EXTRA_CALL_ACTION, "end")
        }
        val endPendingIntent = PendingIntent.getBroadcast(
            this,
            103,
            endBroadcastIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val modeTitle = if (state.mode == "video") "Video call" else "Voice call"
        val bodyText = if (state.muted) {
            "${state.statusLabel} · Mic muted · Tap to return"
        } else {
            "${state.statusLabel} · Tap to return"
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("$modeTitle · ${state.peerName}")
            .setContentText(bodyText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(false)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(returnPendingIntent)
            .addAction(0, "Return", returnPendingIntent)
            .addAction(0, if (state.muted) "Unmute" else "Mute", mutePendingIntent)
            .addAction(0, "End call", endPendingIntent)

        if (state.connectedAtMs > 0L) {
            builder.setWhen(state.connectedAtMs)
            builder.setUsesChronometer(true)
        }

        return builder.build()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "knect:ActiveCallWakeLock").apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(4 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {
        }

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm.createWifiLock(lockMode, "knect:ActiveCallWifiLock").apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Exception) {
        }
    }

    private fun ensureCommunicationAudioMode() {
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (previousAudioMode == null) {
                previousAudioMode = am.mode
            }
            if (am.mode != AudioManager.MODE_IN_COMMUNICATION) {
                am.mode = AudioManager.MODE_IN_COMMUNICATION
            }
        } catch (_: Exception) {
        }
    }

    private fun restoreAudioMode() {
        try {
            val prev = previousAudioMode ?: return
            previousAudioMode = null
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.mode = prev
        } catch (_: Exception) {
        }
    }

    private fun stopCallForeground() {
        currentCallId = null
        activeCall = null
        releaseLocks()
        restoreAudioMode()
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        stopSelf()
    }
}

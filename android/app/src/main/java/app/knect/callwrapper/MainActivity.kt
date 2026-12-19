package app.knect.callwrapper

import android.Manifest
import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.Rational
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    companion object {
        const val ACTION_NATIVE_CALL_EVENT = "app.knect.callwrapper.NATIVE_CALL_EVENT"
        const val EXTRA_CALL_ID = "call_id"
        const val EXTRA_CALL_ACTION = "call_action"
    }

    private lateinit var webView: WebView
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingNativeWebResources: MutableList<String> = mutableListOf()

    private val callEventReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val callId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
            val action = intent.getStringExtra(EXTRA_CALL_ACTION).orEmpty()
            if (action.isNotEmpty()) {
                dispatchNativeCallActionToWeb(callId, action)
            }
        }
    }

    private val runtimePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val pending = pendingWebPermissionRequest
            val resources = pendingNativeWebResources.toList()
            pendingWebPermissionRequest = null
            pendingNativeWebResources.clear()

            if (pending != null && resources.isNotEmpty()) {
                val allowed = mutableListOf<String>()
                for (res in resources) {
                    val neededPerm = when (res) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> Manifest.permission.RECORD_AUDIO
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> Manifest.permission.CAMERA
                        else -> null
                    }
                    if (neededPerm == null || isPermissionGranted(neededPerm) || results[neededPerm] == true) {
                        allowed.add(res)
                    }
                }
                if (allowed.isNotEmpty()) {
                    pending.grant(allowed.toTypedArray())
                } else {
                    pending.deny()
                }
            }
            dispatchPermissionsUpdatedToWeb()
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            addJavascriptInterface(KnectAndroidBridge(), "KnectAndroidBridge")
        }

        val appOrigin = getString(R.string.knect_server_url)
        val parsedOriginHost = Uri.parse(appOrigin).host.orEmpty()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val host = uri.host.orEmpty()
                return if (host == parsedOriginHost || uri.scheme == "about" || uri.scheme == "blob") {
                    false
                } else {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    true
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val requested = request.resources ?: emptyArray()
                    val missingAndroidPerms = mutableListOf<String>()
                    val immediatelyGrantable = mutableListOf<String>()

                    for (res in requested) {
                        when (res) {
                            PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                                if (isPermissionGranted(Manifest.permission.RECORD_AUDIO)) {
                                    immediatelyGrantable.add(res)
                                } else {
                                    missingAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
                                }
                            }

                            PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                                if (isPermissionGranted(Manifest.permission.CAMERA)) {
                                    immediatelyGrantable.add(res)
                                } else {
                                    missingAndroidPerms.add(Manifest.permission.CAMERA)
                                }
                            }

                            else -> immediatelyGrantable.add(res)
                        }
                    }

                    if (missingAndroidPerms.isEmpty()) {
                        if (immediatelyGrantable.isNotEmpty()) {
                            request.grant(immediatelyGrantable.toTypedArray())
                        } else {
                            request.deny()
                        }
                    } else {
                        pendingWebPermissionRequest = request
                        pendingNativeWebResources = requested.toMutableList()
                        runtimePermissionLauncher.launch(missingAndroidPerms.distinct().toTypedArray())
                    }
                }
            }
        }

        setContentView(webView)
        ContextCompat.registerReceiver(
            this,
            callEventReceiver,
            IntentFilter(ACTION_NATIVE_CALL_EVENT),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else if (CallForegroundService.currentCallId != null) {
                        // Move task to background instead of killing an ongoing call
                        moveTaskToBack(true)
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        )

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(appOrigin)
        }
        handleLaunchIntent(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        dispatchPermissionsUpdatedToWeb()
    }

    override fun onPause() {
        // Deliberately DO NOT call webView.onPause() or webView.pauseTimers() while a call
        // is active so WebRTC audio, WebSocket heartbeats, and timers continue undisturbed.
        super.onPause()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            CallForegroundService.currentCallId != null &&
            CallForegroundService.currentMode == "video"
        ) {
            try {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(9, 16))
                    .build()
                enterPictureInPictureMode(params)
            } catch (_: Exception) {
            }
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(callEventReceiver)
        } catch (_: Exception) {
        }
        if (isFinishing) {
            CallForegroundService.stop(this, CallForegroundService.currentCallId)
        }
        super.onDestroy()
    }

    private fun handleLaunchIntent(intent: Intent?) {
        intent ?: return
        val callId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
        val action = intent.getStringExtra(EXTRA_CALL_ACTION).orEmpty()
        if (action.isNotEmpty()) {
            dispatchNativeCallActionToWeb(callId, action)
        }
    }

    private fun isPermissionGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun permissionStatusString(permission: String): String {
        if (isPermissionGranted(permission)) return "granted"
        return if (shouldShowRequestPermissionRationale(permission)) "denied" else "prompt"
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        return try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.isIgnoringBatteryOptimizations(packageName)
        } catch (_: Exception) {
            true
        }
    }

    private fun dispatchNativeCallActionToWeb(callId: String, action: String) {
        val payload = JSONObject().apply {
            put("callId", callId)
            put("action", action)
        }
        runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('knect:native-call-action', { detail: $payload }));",
                null
            )
        }
    }

    private fun dispatchPermissionsUpdatedToWeb() {
        val snapshotJson = buildPermissionStateJson()
        runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('knect:native-permissions-updated', { detail: $snapshotJson }));",
                null
            )
        }
    }

    private fun buildPermissionStateJson(): String {
        val postNotifRequired = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        val notifStatus = if (postNotifRequired) {
            permissionStatusString(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            "granted"
        }

        return JSONObject().apply {
            put("available", true)
            put("microphone", permissionStatusString(Manifest.permission.RECORD_AUDIO))
            put("camera", permissionStatusString(Manifest.permission.CAMERA))
            put("notifications", notifStatus)
            put("postNotificationsRequired", postNotifRequired)
            put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations())
        }.toString()
    }

    inner class KnectAndroidBridge {

        @JavascriptInterface
        fun isNativeWrapper(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun startCallService(payloadJson: String) {
            CallForegroundService.startOrUpdate(this@MainActivity, payloadJson)
        }

        @JavascriptInterface
        fun updateCallService(payloadJson: String) {
            CallForegroundService.startOrUpdate(this@MainActivity, payloadJson)
        }

        @JavascriptInterface
        fun stopCallService(callId: String) {
            CallForegroundService.stop(this@MainActivity, callId)
        }

        @JavascriptInterface
        fun getPermissionStateJson(): String {
            return buildPermissionStateJson()
        }

        @JavascriptInterface
        fun requestCallPermissions(includeCamera: Boolean) {
            runOnUiThread {
                val needed = mutableListOf<String>()
                if (!isPermissionGranted(Manifest.permission.RECORD_AUDIO)) {
                    needed.add(Manifest.permission.RECORD_AUDIO)
                }
                if (includeCamera && !isPermissionGranted(Manifest.permission.CAMERA)) {
                    needed.add(Manifest.permission.CAMERA)
                }
                if (
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    !isPermissionGranted(Manifest.permission.POST_NOTIFICATIONS)
                ) {
                    needed.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                if (needed.isNotEmpty()) {
                    runtimePermissionLauncher.launch(needed.toTypedArray())
                } else {
                    dispatchPermissionsUpdatedToWeb()
                }
            }
        }

        @JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                val intent = Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", packageName, null)
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
            }
        }

        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestBatteryOptimizationExemption() {
            runOnUiThread {
                if (isIgnoringBatteryOptimizations()) return@runOnUiThread
                try {
                    val intent = Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(intent)
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }
}

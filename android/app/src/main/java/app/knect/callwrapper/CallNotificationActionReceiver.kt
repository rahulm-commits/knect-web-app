package app.knect.callwrapper

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class CallNotificationActionReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_NOTIFICATION_CONTROL = "app.knect.callwrapper.action.NOTIFICATION_CONTROL"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_NOTIFICATION_CONTROL) return
        val callId = intent.getStringExtra(MainActivity.EXTRA_CALL_ID).orEmpty()
        val callAction = intent.getStringExtra(MainActivity.EXTRA_CALL_ACTION).orEmpty()
        val muted = intent.getBooleanExtra(CallForegroundService.EXTRA_MUTED, false)

        if (callAction == "mute" || callAction == "unmute") {
            val updateIntent = Intent(context, CallForegroundService::class.java).apply {
                action = CallForegroundService.ACTION_TOGGLE_MUTE_FROM_NOTIF
                putExtra(CallForegroundService.EXTRA_CALL_ID, callId)
                putExtra(CallForegroundService.EXTRA_MUTED, muted)
            }
            ContextCompat.startForegroundService(context, updateIntent)
        } else if (callAction == "end") {
            CallForegroundService.stop(context, callId)
        }

        val eventIntent = Intent(MainActivity.ACTION_NATIVE_CALL_EVENT).apply {
            setPackage(context.packageName)
            putExtra(MainActivity.EXTRA_CALL_ID, callId)
            putExtra(MainActivity.EXTRA_CALL_ACTION, callAction)
        }
        context.sendBroadcast(eventIntent)
    }
}

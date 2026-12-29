package com.terminalchat.background

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

private const val TAG = "TerminalChat"
private const val CHANNEL = "connection"
private const val NOTIFICATION = 4711
private const val TASK = "TerminalChatConnection"
private const val ACTION_WAKE = "com.terminalchat.background.WAKE"

/** Look after the connection at least this often. */
private const val WAKE_EVERY_MS = 12 * 60 * 1000L

/** Long enough to find out that a connection is dead, and to make a new one. */
private const val AWAKE_MS = 20 * 1000L

/**
 * Keeps the app alive and connected while it is not on screen.
 *
 * It does not keep the phone awake. While the phone sleeps, a message or a ping of the
 * relay wakes it for a moment, and Android answers the ping by itself. Only when the
 * network changes, and every few minutes, the phone is kept awake for some seconds, so
 * the app can see whether the connection still works.
 */
class ConnectionService : Service() {
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var task: Pair<ReactContext, Int>? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!showNotification() || !isEnabled(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    runJavaScript()
    watchNetwork()
    planWake()
    if (intent?.action == ACTION_WAKE) {
      wake()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    networkCallback?.let { connectivity().unregisterNetworkCallback(it) }
    networkCallback = null
    alarms().cancel(wakeIntent())
    task?.let { (context, id) ->
      UiThreadUtil.runOnUiThread { HeadlessJsTaskContext.getInstance(context).finishTask(id) }
    }
    task = null
    super.onDestroy()
  }

  private fun showNotification(): Boolean {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val channel = NotificationChannel(CHANNEL, "Connection", NotificationManager.IMPORTANCE_LOW)
    channel.setShowBadge(false)
    manager.createNotificationChannel(channel)

    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val notification = Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.terminalchat_prompt)
      .setContentTitle("TerminalChat")
      .setContentText("Ready for new messages")
      .setContentIntent(open)
      .setOngoing(true)
      .build()

    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION, notification)
      }
      true
    } catch (e: IllegalStateException) {
      // Android does not always allow it from the background. The next time the app is
      // opened it works again.
      Log.w(TAG, "cannot stay connected in the background: ${e.message}")
      false
    }
  }

  // ---- JavaScript, where the whole app runs ------------------------------------------

  /**
   * A task that never ends makes the timers of the app go on while it is not on screen.
   * When Android has closed the app, this starts it again without a window.
   */
  private fun runJavaScript() {
    val host = (application as ReactApplication).reactHost ?: return
    val running = host.currentReactContext
    if (running != null) {
      startTask(running)
      return
    }
    host.addReactInstanceEventListener(object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        host.removeReactInstanceEventListener(this)
        startTask(context)
      }
    })
    host.start()
  }

  private fun startTask(context: ReactContext) {
    if (task?.first === context) {
      return
    }
    UiThreadUtil.runOnUiThread {
      val config = HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true)
      task = context to HeadlessJsTaskContext.getInstance(context).startTask(config)
    }
  }

  // ---- Looking after the connection ----------------------------------------------------

  private fun connectivity() = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

  private fun alarms() = getSystemService(Context.ALARM_SERVICE) as AlarmManager

  private fun wakeIntent(): PendingIntent {
    val intent = Intent(this, ConnectionService::class.java).setAction(ACTION_WAKE)
    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    return PendingIntent.getForegroundService(this, 0, intent, flags)
  }

  private fun watchNetwork() {
    if (networkCallback != null) {
      return
    }
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) = wake()
    }
    connectivity().registerDefaultNetworkCallback(callback)
    networkCallback = callback
  }

  private fun planWake() {
    val at = SystemClock.elapsedRealtime() + WAKE_EVERY_MS
    alarms().setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, wakeIntent())
  }

  private fun wake() {
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$TAG:connection").acquire(AWAKE_MS)
    onWake?.invoke()
  }

  companion object {
    /** Tells the app to look after its connection. */
    @Volatile
    var onWake: (() -> Unit)? = null

    private fun settings(context: Context) =
      context.getSharedPreferences("terminalchat.background", Context.MODE_PRIVATE)

    fun isEnabled(context: Context) = settings(context).getBoolean("enabled", false)

    fun setEnabled(context: Context, enabled: Boolean) {
      settings(context).edit().putBoolean("enabled", enabled).apply()
    }

    fun start(context: Context) {
      try {
        context.startForegroundService(Intent(context, ConnectionService::class.java))
      } catch (e: IllegalStateException) {
        Log.w(TAG, "cannot start in the background: ${e.message}")
      }
    }
  }
}

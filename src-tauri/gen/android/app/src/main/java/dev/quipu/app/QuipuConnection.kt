package dev.quipu.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Keeps Quipu connected to social-core while the app is closed, so new messages notify without
 * Google's push service. Android requires a quiet "Quipu is connected" notification for this.
 * The server already applies mutes and Modes: this only shows its "notify" events, and only while
 * the app is not on screen (the open app notifies by itself).
 * Turned on and off by the app writing push.json (see src-tauri/src/lib.rs, push_service).
 */
class QuipuConnection : Service() {
  companion object {
    @Volatile var appVisible = false
    private const val STATUS_ID = 1
    private const val CH_STATUS = "connection"
    private const val CH_MESSAGES = "messages"
    private const val MAX_DELAY_MS = 60_000L

    fun configFile(ctx: Context): File {
      val data = if (Build.VERSION.SDK_INT >= 24) ctx.dataDir else File(ctx.applicationInfo.dataDir)
      return File(data, "push.json") // Tauri's app_data_dir on Android is the app's data folder itself
    }

    fun config(ctx: Context): JSONObject? =
      try { JSONObject(configFile(ctx).readText()).takeIf { it.optBoolean("on") && it.optString("url").isNotEmpty() } } catch (e: Exception) { null }

    /** Starts or stops the connection to match push.json. */
    fun sync(ctx: Context) {
      val intent = Intent(ctx, QuipuConnection::class.java)
      if (config(ctx) != null) {
        try { ContextCompat.startForegroundService(ctx, intent) } catch (e: Exception) { /* not allowed right now; tried again on the next start */ }
      } else {
        ctx.stopService(intent)
      }
    }
  }

  private val http = OkHttpClient.Builder().pingInterval(30, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
  private val main = Handler(Looper.getMainLooper())
  private var ws: WebSocket? = null
  private var delay = 2_000L
  private var stopped = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CH_STATUS, "Connection", NotificationManager.IMPORTANCE_MIN).apply {
        description = "Shown while Quipu stays connected for new messages"; setShowBadge(false)
      })
      nm.createNotificationChannel(NotificationChannel(CH_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH))
    }
    val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0
    ServiceCompat.startForeground(this, STATUS_ID, status("Connecting…"), type)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (ws == null) connect()
    return START_STICKY
  }

  override fun onDestroy() {
    stopped = true
    main.removeCallbacksAndMessages(null)
    ws?.close(1000, null)
    ws = null
    super.onDestroy()
  }

  private fun openApp(): PendingIntent = PendingIntent.getActivity(
    this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

  private fun status(text: String): Notification = NotificationCompat.Builder(this, CH_STATUS)
    .setSmallIcon(R.drawable.ic_stat_quipu).setContentTitle("Quipu is connected").setContentText(text)
    .setOngoing(true).setSilent(true).setPriority(NotificationCompat.PRIORITY_MIN).setContentIntent(openApp()).build()

  private fun setStatus(text: String) {
    try { NotificationManagerCompat.from(this).notify(STATUS_ID, status(text)) } catch (e: SecurityException) { /* no permission */ }
  }

  private fun connect() {
    if (stopped) return
    val cfg = config(this) ?: run { stopSelf(); return }
    val url = cfg.getString("url").trimEnd('/').replaceFirst(Regex("^http"), "ws") + "/v1/events"
    val token = cfg.optString("token")
    ws = http.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        webSocket.send(JSONObject().put("type", "auth").put("token", token).toString())
        delay = 2_000L
        setStatus("New messages will notify you")
      }
      override fun onMessage(webSocket: WebSocket, text: String) {
        val e = try { JSONObject(text) } catch (x: Exception) { return }
        if (e.optString("type") == "notify") show(e)
      }
      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = retry(webSocket)
      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = retry(webSocket)
    })
  }

  private fun retry(socket: WebSocket) {
    main.post {
      if (ws !== socket || stopped) return@post
      ws = null
      setStatus("Can't reach your server. Trying again")
      main.postDelayed({ if (ws == null) connect() }, delay)
      delay = (delay * 2).coerceAtMost(MAX_DELAY_MS)
    }
  }

  /** Same id per chat as the app uses (Java's String.hashCode), so one chat shows one notification. */
  private fun show(e: JSONObject) {
    if (appVisible) return
    val chat = e.optString("chatId")
    val n = NotificationCompat.Builder(this, CH_MESSAGES)
      .setSmallIcon(R.drawable.ic_stat_quipu).setColor(0xFFFF8A65.toInt()) // the logo's warm accent
      .setContentTitle(e.optString("title", "Quipu")).setContentText(e.optString("body"))
      .setStyle(NotificationCompat.BigTextStyle().bigText(e.optString("body")))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE).setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true).setContentIntent(openApp()).build()
    try { NotificationManagerCompat.from(this).notify(chat.hashCode(), n) } catch (x: SecurityException) { /* notifications not allowed */ }
  }
}

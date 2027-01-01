package dev.quipu.app

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.FileObserver
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  /** Watches push.json, so turning notifications on or off in the app starts or stops the connection at once. */
  private var watcher: FileObserver? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    keepAboveKeyboard()
    val file = QuipuConnection.configFile(this)
    file.parentFile?.mkdirs()
    @Suppress("DEPRECATION")
    watcher = object : FileObserver(file.parentFile!!.path, CLOSE_WRITE or MOVED_TO) {
      override fun onEvent(event: Int, path: String?) {
        if (path == file.name) runOnUiThread { QuipuConnection.sync(this@MainActivity); if (QuipuConnection.appVisible) askBatteryOnce() }
      }
    }.also { it.startWatching() }
    QuipuConnection.sync(this)
  }

  /**
   * Ends the page where the keyboard begins. Edge to edge, Android leaves that to the app: without this the page keeps
   * its full height and slides up under the status bar with its header, and it never learns how tall the keyboard is.
   */
  private fun keepAboveKeyboard() {
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { content, insets ->
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      content.setPadding(0, 0, 0, keyboard)
      if (keyboard == 0) return@setOnApplyWindowInsetsListener insets
      // The navigation bar is under the keyboard now: the page must not make room for either of them again.
      val bars = WindowInsetsCompat.Type.systemBars()
      val b = insets.getInsets(bars)
      WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
        .setInsets(bars, Insets.of(b.left, b.top, b.right, 0))
        .build()
    }
  }

  override fun onResume() {
    super.onResume()
    QuipuConnection.appVisible = true
    askBatteryOnce()
  }

  override fun onPause() {
    QuipuConnection.appVisible = false
    super.onPause()
  }

  override fun onDestroy() {
    watcher?.stopWatching()
    super.onDestroy()
  }

  /** Battery saving can cut the connection while the phone sleeps; ask Android once to let Quipu stay connected. */
  @SuppressLint("BatteryLife")
  private fun askBatteryOnce() {
    if (QuipuConnection.config(this) == null) return
    val prefs = getSharedPreferences("quipu", MODE_PRIVATE)
    if (prefs.getBoolean("askedBattery", false)) return
    if (getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)) return
    try {
      startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
      prefs.edit().putBoolean("askedBattery", true).apply() // asked once, only when it could be shown
    } catch (e: Exception) { /* not offered on this phone */ }
  }
}

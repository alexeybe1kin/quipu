package dev.quipu.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Reconnects after the phone restarts or Quipu is updated, if notifications are on. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) QuipuConnection.sync(context)
  }
}

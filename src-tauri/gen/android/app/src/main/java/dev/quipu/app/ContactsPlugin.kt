package dev.quipu.app

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.provider.ContactsContract.CommonDataKinds.Phone
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlin.concurrent.thread

@InvokeArg
class ReadArgs {
  var ask: Boolean = false
}

/** Names and numbers from the phone's address book (src-tauri/src/contacts.rs). Nothing is read before the owner allows it. */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.READ_CONTACTS], alias = "contacts")])
class ContactsPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun read(invoke: Invoke) {
    if (!allowed() && invoke.parseArgs(ReadArgs::class.java).ask) requestPermissionForAlias("contacts", invoke, "asked")
    else answer(invoke)
  }

  @PermissionCallback
  fun asked(invoke: Invoke) = answer(invoke)

  private fun allowed() = ContextCompat.checkSelfPermission(activity, Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

  /** Commands arrive on the main thread; reading must not hold it up. */
  private fun answer(invoke: Invoke) {
    thread {
      try {
        val ok = allowed()
        invoke.resolve(JSObject().apply { put("allowed", ok); put("contacts", if (ok) list() else JSArray()) })
      } catch (e: Exception) { invoke.reject(e.message ?: "Couldn't read the contacts") }
    }
  }

  /** Android knows most numbers with their country code; one it can't place is kept as typed, and the server decides. */
  private fun list(): JSArray {
    val out = JSArray()
    val seen = HashSet<String>()
    val cols = arrayOf(Phone.DISPLAY_NAME_PRIMARY, Phone.NORMALIZED_NUMBER, Phone.NUMBER)
    activity.contentResolver.query(Phone.CONTENT_URI, cols, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        val name = c.getString(0) ?: continue
        val phone = c.getString(1) ?: c.getString(2) ?: continue
        if (seen.add(phone)) out.put(JSObject().apply { put("name", name); put("phone", phone) })
      }
    }
    return out
  }
}

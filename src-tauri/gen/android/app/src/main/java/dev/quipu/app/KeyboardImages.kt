package dev.quipu.app

import android.content.ClipDescription
import android.net.Uri
import android.util.Base64
import android.util.Log
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.WebView
import androidx.core.view.inputmethod.EditorInfoCompat
import androidx.core.view.inputmethod.InputConnectionCompat
import kotlin.concurrent.thread

/**
 * Images from the keyboard: its clipboard ("Paste" with a picture), stickers and GIFs. A keyboard offers them only to
 * a field that says it takes images, and the system webview does not say so for a text field. This says so, reads the
 * image, and hands it to the page as an event (src/core/keyboardImage.ts). Called from RustWebView, see .cargo/config.toml.
 */
object KeyboardImages {
  private const val MAX_BYTES = 32 * 1024 * 1024
  private val TYPES = arrayOf("image/*", "image/png", "image/jpeg", "image/gif", "image/webp")

  @Suppress("DEPRECATION") // the newer form goes through the view's drop listener, which the webview already uses
  fun connect(view: WebView, connection: InputConnection?, info: EditorInfo): InputConnection? {
    if (connection == null) return null
    EditorInfoCompat.setContentMimeTypes(info, TYPES)
    return InputConnectionCompat.createWrapper(connection, info) { content, flags, _ ->
      val type = imageType(content.description)
      if (type == null) false
      else {
        val ask = flags and InputConnectionCompat.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0
        thread {
          try {
            if (ask) content.requestPermission()
            send(view, content.contentUri, type)
          } catch (e: Exception) {
            Log.w("Quipu", "could not read the keyboard's image", e)
          } finally {
            if (ask) content.releasePermission()
          }
        }
        true
      }
    }
  }

  private fun imageType(d: ClipDescription): String? =
    (0 until d.mimeTypeCount).map { d.getMimeType(it) }.firstOrNull { it.startsWith("image/") }

  private fun send(view: WebView, uri: Uri, offered: String) {
    val resolver = view.context.contentResolver
    val type = (if (offered == "image/*") resolver.getType(uri) else offered) ?: "image/png"
    if (!Regex("image/[a-z0-9.+-]+").matches(type)) return // it goes into a script below
    val bytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: return
    if (bytes.isEmpty() || bytes.size > MAX_BYTES) return
    val data = Base64.encodeToString(bytes, Base64.NO_WRAP)
    val script = "window.dispatchEvent(new CustomEvent('quipu:keyboard-image',{detail:{type:'$type',data:'$data'}}))"
    view.post { view.evaluateJavascript(script, null) }
  }
}

package dev.quipu.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentResolver
import android.content.ContentUris
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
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
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.Executors

@InvokeArg
class ShotsArgs {
  var album: String? = null
  var offset: Int = 0
  var limit: Int = 24
}

@InvokeArg
class CopyArgs {
  var id: Long = 0
}

/**
 * The phone's photos and videos, for the panel under the message box (src/ui/AttachSheet.tsx). The page cannot see the
 * gallery itself, so this lists it newest first, makes the small pictures, and copies a picked file into the app's
 * cache for src/gallery.rs to read. Nothing is read before the owner allows it.
 */
@TauriPlugin(
  permissions = [
    Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "storage"),
    Permission(strings = [Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO], alias = "media"),
    Permission(
      strings = [Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED],
      alias = "mediaOrChosen"
    )
  ]
)
class GalleryPlugin(private val activity: Activity) : Plugin(activity) {
  private val pool = Executors.newFixedThreadPool(4)
  private val jobs = Executors.newCachedThreadPool()
  private val files: Uri = MediaStore.Files.getContentUri("external")
  private val resolver get() = activity.contentResolver

  /** Answers `access`: "all", "some" (Android 14: only the photos the owner chose) or "no". */
  @Command
  fun access(invoke: Invoke) = invoke.resolve(JSObject().apply { put("access", accessNow()) })

  /** Android's own question; asking again with "some" lets the owner choose more photos. */
  @Command
  fun ask(invoke: Invoke) {
    if (accessNow() == "all") return access(invoke)
    val alias = when {
      Build.VERSION.SDK_INT >= 34 -> "mediaOrChosen"
      Build.VERSION.SDK_INT >= 33 -> "media"
      else -> "storage"
    }
    requestPermissionForAlias(alias, invoke, "asked")
  }

  @PermissionCallback
  fun asked(invoke: Invoke) = access(invoke)

  @Command
  fun shots(invoke: Invoke) {
    val args = invoke.parseArgs(ShotsArgs::class.java)
    work(invoke) {
      val found = query(args.album, args.limit, args.offset)
      val thumbs = found.map { s -> pool.submit(Callable { thumb(s.getLong("id"), s.getBoolean("video")) }) }
      val list = JSArray()
      found.forEachIndexed { i, s ->
        s.put("id", s.getLong("id").toString())
        s.put("thumb", thumbs[i].get())
        list.put(s)
      }
      JSObject().apply { put("shots", list); put("more", found.size == args.limit) }
    }
  }

  /** The folders with photos or videos, the one used last first. */
  @Command
  fun albums(invoke: Invoke) = work(invoke) {
    val names = LinkedHashMap<String, String>()
    val counts = HashMap<String, Int>()
    resolver.query(files, arrayOf(BUCKET, BUCKET_NAME), MEDIA, null, "$ADDED DESC")?.use { c ->
      while (c.moveToNext()) {
        val id = c.getString(0) ?: continue
        names.getOrPut(id) { c.getString(1) ?: "Other" }
        counts[id] = (counts[id] ?: 0) + 1
      }
    }
    val list = JSArray()
    names.forEach { (id, name) -> list.put(JSObject().apply { put("id", id); put("name", name); put("count", counts[id]) }) }
    JSObject().apply { put("albums", list) }
  }

  /** Copies one file into the cache; src/gallery.rs reads the copy and deletes it. */
  @Command
  fun copy(invoke: Invoke) {
    val id = invoke.parseArgs(CopyArgs::class.java).id
    work(invoke) {
      val dir = File(activity.cacheDir, "gallery").apply { mkdirs() }
      val out = File(dir, UUID.randomUUID().toString())
      try {
        resolver.openInputStream(ContentUris.withAppendedId(files, id))!!.use { from -> out.outputStream().use { from.copyTo(it) } }
      } catch (e: Exception) {
        out.delete()
        throw e
      }
      JSObject().apply { put("path", out.path) }
    }
  }

  /** Commands arrive on the main thread; reading the gallery must not hold it up. */
  private fun work(invoke: Invoke, job: () -> JSObject) {
    jobs.execute {
      try { invoke.resolve(job()) } catch (e: Exception) { invoke.reject(e.message ?: "Couldn't read the gallery") }
    }
  }

  @SuppressLint("InlinedApi")
  private fun accessNow(): String {
    fun has(p: String) = ContextCompat.checkSelfPermission(activity, p) == PackageManager.PERMISSION_GRANTED
    return when {
      Build.VERSION.SDK_INT < 33 -> if (has(Manifest.permission.READ_EXTERNAL_STORAGE)) "all" else "no"
      has(Manifest.permission.READ_MEDIA_IMAGES) && has(Manifest.permission.READ_MEDIA_VIDEO) -> "all"
      has(Manifest.permission.READ_MEDIA_IMAGES) || has(Manifest.permission.READ_MEDIA_VIDEO) -> "some"
      Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) -> "some"
      else -> "no"
    }
  }

  private fun query(album: String?, limit: Int, offset: Int): List<JSObject> {
    val dur = Build.VERSION.SDK_INT >= 29 // the shared table has lengths only from Android 10
    val cols = arrayOf(MediaStore.MediaColumns._ID, TYPE, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.SIZE) +
      (if (dur) arrayOf("duration") else emptyArray())
    val where = if (album == null) MEDIA else "$MEDIA AND $BUCKET=?"
    val args = album?.let { arrayOf(it) }
    val order = "$ADDED DESC, ${MediaStore.MediaColumns._ID} DESC"
    val c: Cursor? = if (Build.VERSION.SDK_INT >= 30) resolver.query(files, cols, Bundle().apply {
      putString(ContentResolver.QUERY_ARG_SQL_SELECTION, where)
      putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, args)
      putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, order)
      putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
      putInt(ContentResolver.QUERY_ARG_OFFSET, offset)
    }, null) else resolver.query(files, cols, where, args, "$order LIMIT $limit OFFSET $offset")
    val list = mutableListOf<JSObject>()
    c?.use {
      while (it.moveToNext()) {
        val video = it.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
        list += JSObject().apply {
          put("id", it.getLong(0))
          put("video", video)
          put("name", it.getString(2) ?: if (video) "video.mp4" else "photo.jpg")
          put("mime", it.getString(3) ?: if (video) "video/mp4" else "image/jpeg")
          put("size", it.getLong(4))
          if (video && dur) put("dur", it.getLong(5))
        }
      }
    }
    return list
  }

  /** A small JPEG as a data address; empty when Android cannot make one (a damaged file). */
  private fun thumb(id: Long, video: Boolean): String = try {
    @Suppress("DEPRECATION")
    val b: Bitmap? = when {
      Build.VERSION.SDK_INT >= 29 -> resolver.loadThumbnail(ContentUris.withAppendedId(files, id), Size(SIDE, SIDE), null)
      video -> MediaStore.Video.Thumbnails.getThumbnail(resolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null)
      else -> MediaStore.Images.Thumbnails.getThumbnail(resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null)
    }
    val out = ByteArrayOutputStream()
    b?.compress(Bitmap.CompressFormat.JPEG, 72, out)
    if (out.size() == 0) "" else "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  } catch (e: Exception) { "" }

  private companion object {
    const val SIDE = 256
    const val TYPE = MediaStore.Files.FileColumns.MEDIA_TYPE
    const val ADDED = MediaStore.MediaColumns.DATE_ADDED
    const val BUCKET = "bucket_id"
    const val BUCKET_NAME = "bucket_display_name"
    const val MEDIA = "$TYPE IN (${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE},${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})"
  }
}

package dev.quipu.app

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONTokener
import kotlin.math.roundToInt

@InvokeArg
class FeedShowArgs {
  lateinit var url: String
  /** Ask for the site's version for computers. */
  var computer: Boolean = false
  lateinit var script: String
  var hosts: Array<String> = emptyArray()
  /** The box, in parts of the page's width and height. */
  var x: Double = 0.0
  var y: Double = 0.0
  var w: Double = 0.0
  var h: Double = 0.0
}

@InvokeArg
class FeedOpenArgs {
  lateinit var url: String
  var computer: Boolean = false
}

/**
 * TikTok and Instagram for the Feed tab (src/ui/FeedScreen.tsx): their own websites in a second WebView above Quipu's
 * page. It has no bridge to Quipu, opens only the hosts src/feed.rs names, and never opens other apps: the sites'
 * "Open app" links go nowhere. Commands arrive on the main thread, as WebViews need.
 */
@TauriPlugin
class FeedPlugin(private val activity: Activity) : Plugin(activity) {
  private var page: WebView? = null
  private var feed: WebView? = null
  private var hosts: Array<String> = emptyArray()
  private var script = ""
  /** The site was just switched: once it is there, Back must not lead to the other one. */
  private var forgetHistory = false

  override fun load(webView: WebView) {
    page = webView
  }

  @Command
  fun show(invoke: Invoke) {
    val args = invoke.parseArgs(FeedShowArgs::class.java)
    val page = page ?: return invoke.reject("The page is not ready")
    val frame = page.parent as? ViewGroup ?: return invoke.reject("The page is not on screen")
    val view = feed ?: create(args).also {
      feed = it
      frame.addView(it)
      load(it, args.url, args.computer)
    }
    fun px(part: Double, of: Int) = (part * of).roundToInt()
    view.layoutParams = FrameLayout.LayoutParams(px(args.w, page.width), px(args.h, page.height)).apply {
      leftMargin = px(args.x, page.width)
      topMargin = px(args.y, page.height)
    }
    if (view.visibility != View.VISIBLE) {
      view.visibility = View.VISIBLE
      wake(view)
    }
    invoke.resolve()
  }

  @Command
  fun hide(invoke: Invoke) {
    feed?.let {
      rest(it)
      it.visibility = View.GONE
      CookieManager.getInstance().flush() // the sign-in stays, even if Android ends the app now
    }
    invoke.resolve()
  }

  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(FeedOpenArgs::class.java)
    forgetHistory = true
    feed?.let { load(it, args.url, args.computer) }
    invoke.resolve()
  }

  /** Answers `link`: the video on screen, or null. */
  @Command
  fun save(invoke: Invoke) {
    val view = feed ?: return invoke.reject("feed not open")
    view.evaluateJavascript("window.__quipuLink ? window.__quipuLink() : null") { json ->
      invoke.resolve(JSObject().apply { put("link", JSONTokener(json ?: "null").nextValue() as? String) })
    }
  }

  @Command
  fun back(invoke: Invoke) {
    val went = feed?.canGoBack() == true
    if (went) feed?.goBack()
    invoke.resolve(JSObject().apply { put("went", went) })
  }

  override fun onPause(activity: AppCompatActivity) {
    feed?.let { rest(it) }
  }

  override fun onResume(activity: AppCompatActivity) {
    feed?.let { if (it.visibility == View.VISIBLE) wake(it) }
  }

  /** Stops the video and remembers it, so that it goes on when the feed is back. */
  private fun rest(view: WebView) {
    view.evaluateJavascript("document.querySelectorAll('video').forEach(v => { if (!v.paused) { v.pause(); v.dataset.quipuRest = '1'; } })", null)
    view.onPause()
  }

  private fun wake(view: WebView) {
    view.onResume()
    view.evaluateJavascript("document.querySelectorAll('video[data-quipu-rest]').forEach(v => { delete v.dataset.quipuRest; v.play().catch(() => {}); })", null)
  }

  override fun onDestroy(activity: AppCompatActivity) = drop()

  private fun drop() {
    val view = feed ?: return
    feed = null
    (view.parent as? ViewGroup)?.removeView(view)
    view.destroy()
  }

  /**
   * Opens a site under the name Chrome gives itself, like its "Desktop site" switch when `computer`. A WebView's own name
   * says "wv" (a browser inside an app), and sites may refuse a sign-in there.
   */
  private fun load(view: WebView, url: String, computer: Boolean) {
    val chrome = WebSettings.getDefaultUserAgent(activity).replace("; wv)", ")").replace(Regex(" Version/[\\d.]+"), "")
    view.settings.userAgentString =
      if (computer) chrome.replaceFirst(Regex("\\([^)]*\\)"), "(X11; Linux x86_64)").replace(" Mobile", "") else chrome
    if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) {
      val now = WebSettingsCompat.getUserAgentMetadata(view.settings)
      WebSettingsCompat.setUserAgentMetadata(view.settings,
        UserAgentMetadata.Builder(now).setMobile(!computer).setPlatform(if (computer) "Linux" else "Android").build())
    }
    view.loadUrl(url)
  }

  private fun allowed(uri: Uri): Boolean {
    val host = uri.host ?: return false
    return uri.scheme == "https" && hosts.any { host == it || host.endsWith(".$it") }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun create(args: FeedShowArgs): WebView {
    hosts = args.hosts
    script = "if (window === window.top) { ${args.script} }"
    val view = WebView(activity)
    view.setBackgroundColor(Color.BLACK)
    view.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      mediaPlaybackRequiresUserGesture = false // the next video starts as you swipe to it
      allowFileAccess = false
      allowContentAccess = false
      useWideViewPort = true // the page's own width rule counts, as in Chrome
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(view, true) // the sites sign in across their own domains
    val early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    if (early) WebViewCompat.addDocumentStartJavaScript(view, script, hosts.flatMap { listOf("https://$it", "https://*.$it") }.toSet())
    view.webChromeClient = object : WebChromeClient() {
      /** No grey play button while a video loads. */
      override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean =
        if (request.isForMainFrame) !allowed(request.url) else request.url.scheme != "https"

      override fun onPageStarted(v: WebView, url: String?, icon: Bitmap?) {
        if (!early) v.evaluateJavascript(script, null)
      }

      override fun onPageFinished(v: WebView, url: String?) {
        if (forgetHistory) { forgetHistory = false; v.clearHistory() }
      }

      /** The process that draws the sites ended (little memory, or a crash): drop the view, so the feed opens afresh. */
      override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
        if (v === feed) drop()
        return true
      }
    }
    return view
  }
}

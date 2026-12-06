package com.cheatlab.pockettube

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()
    private val frameInFlight = AtomicBoolean(false)

    private lateinit var linkInput: EditText
    private lateinit var stickInput: EditText
    private lateinit var statusText: TextView
    private lateinit var webView: WebView

    @Volatile private var streaming = false
    @Volatile private var targetBase = "http://192.168.4.1"
    private var videoLoaded = false

    private val captureLoop = object : Runnable {
        override fun run() {
            if (!streaming) return
            captureOneFrame()
            ui.postDelayed(this, 160L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8, 12, 19)
        window.navigationBarColor = Color.rgb(8, 12, 19)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(10))
            setBackgroundColor(Color.rgb(8, 12, 19))
        }

        val heading = TextView(this).apply {
            text = "POCKETTUBE  /  BRIDGE"
            textSize = 19f
            setTextColor(Color.WHITE)
            letterSpacing = 0.08f
        }
        root.addView(heading, matchWrap())

        val subtitle = TextView(this).apply {
            text = "YouTube → M5StickS3 · 240 × 135"
            textSize = 12f
            setTextColor(Color.rgb(133, 163, 190))
            setPadding(0, dp(3), 0, dp(8))
        }
        root.addView(subtitle, matchWrap())

        stickInput = makeInput("Адрес стика", "192.168.4.1")
        root.addView(stickInput, sizedInput())

        linkInput = makeInput("Ссылка YouTube", "")
        root.addView(linkInput, sizedInput())

        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val loadButton = makeButton("ЗАГРУЗИТЬ") { loadYoutube() }
        val streamButton = makeButton("НА СТИК") { startRelay() }
        buttons.addView(loadButton, LinearLayout.LayoutParams(0, dp(44), 1f).apply {
            marginEnd = dp(5)
        })
        buttons.addView(streamButton, LinearLayout.LayoutParams(0, dp(44), 1f).apply {
            marginStart = dp(5)
        })
        root.addView(buttons, matchWrap())

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            webChromeClient = WebChromeClient()
            webViewClient = WebViewClient()
        }
        val widthDp = resources.displayMetrics.widthPixels / resources.displayMetrics.density
        val playerHeight = (widthDp * 9f / 16f * resources.displayMetrics.density).toInt()
        root.addView(webView, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            playerHeight.coerceAtLeast(dp(150))
        ).apply {
            topMargin = dp(10)
            bottomMargin = dp(8)
        })

        statusText = TextView(this).apply {
            text = "1. Подключи телефон к сети стика.\n2. Вставь ссылку YouTube и загрузи ролик.\n3. Нажми «НА СТИК», затем Play в плеере."
            textSize = 12f
            setTextColor(Color.rgb(184, 203, 220))
            setPadding(dp(2), dp(4), dp(2), dp(4))
        }
        root.addView(statusText, matchWrap())

        val stopButton = makeButton("ОСТАНОВИТЬ ТРАНСЛЯЦИЮ") { stopRelay() }
        root.addView(stopButton, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(42)
        ).apply { topMargin = dp(4) })

        val note = TextView(this).apply {
            text = "Телефон декодирует официальный встроенный плеер и отправляет на Stick только новые уменьшенные кадры. Видео не сохраняется."
            textSize = 10f
            setTextColor(Color.rgb(105, 129, 151))
            setPadding(0, dp(7), 0, 0)
        }
        root.addView(note, matchWrap())

        setContentView(root)
    }

    private fun loadYoutube() {
        val id = extractVideoId(linkInput.text.toString())
        if (id == null) {
            status("Не получилось распознать ссылку. Нужна обычная ссылка YouTube.")
            return
        }

        val html = """
            <!doctype html>
            <html>
            <head>
              <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
              <style>
                html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}
                iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
              </style>
            </head>
            <body>
              <iframe
                src="https://www.youtube-nocookie.com/embed/$id?playsinline=1&controls=1&rel=0&autoplay=0"
                title="YouTube video player"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowfullscreen>
              </iframe>
            </body>
            </html>
        """.trimIndent()

        videoLoaded = true
        webView.loadDataWithBaseURL(
            "https://www.youtube-nocookie.com/",
            html,
            "text/html",
            "UTF-8",
            null
        )
        status("Ролик загружен. Нажми Play в окне плеера, затем «НА СТИК».")
    }

    private fun extractVideoId(raw: String): String? {
        val value = raw.trim()
        if (value.matches(Regex("[A-Za-z0-9_-]{11}"))) return value

        return try {
            val uri = Uri.parse(if (value.startsWith("http")) value else "https://" + value)
            val host = (uri.host ?: "").lowercase()
            val candidate = when {
                host == "youtu.be" || host.endsWith(".youtu.be") -> uri.lastPathSegment
                host.contains("youtube.com") -> {
                    uri.getQueryParameter("v")
                        ?: uri.pathSegments.firstOrNull { it == "embed" || it == "shorts" || it == "live" }
                            ?.let { marker ->
                                val index = uri.pathSegments.indexOf(marker)
                                uri.pathSegments.getOrNull(index + 1)
                            }
                }
                else -> null
            }
            candidate?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{11}")) }
        } catch (_: Exception) {
            null
        }
    }

    private fun startRelay() {
        if (!videoLoaded) {
            loadYoutube()
            if (!videoLoaded) return
        }
        val base = deviceBaseUrl() ?: return
        targetBase = base
        status("Подключаюсь к стику…")

        network.execute {
            try {
                postForm(base + "/api/video/start", mapOf("title" to "YouTube"))
                ui.post {
                    streaming = true
                    status("ТРАНСЛЯЦИЯ АКТИВНА · нажми Play в плеере. Отправка до 6 кадров/с.")
                    ui.removeCallbacks(captureLoop)
                    ui.post(captureLoop)
                }
            } catch (e: Exception) {
                ui.post { status("Не удалось подключиться: " + (e.message ?: "нет ответа")) }
            }
        }
    }

    private fun stopRelay() {
        streaming = false
        ui.removeCallbacks(captureLoop)
        val base = deviceBaseUrl() ?: return
        targetBase = base
        network.execute {
            try {
                postForm(base + "/api/video/stop", emptyMap())
                ui.post { status("Трансляция остановлена.") }
            } catch (e: Exception) {
                ui.post { status("Стик не ответил: " + (e.message ?: "ошибка")) }
            }
        }
    }

    private fun captureOneFrame() {
        if (!frameInFlight.compareAndSet(false, true)) return
        if (!::webView.isInitialized || webView.width < 8 || webView.height < 8 || !webView.isShown) {
            frameInFlight.set(false)
            return
        }

        val location = IntArray(2)
        webView.getLocationInWindow(location)
        val sourceRect = Rect(
            location[0],
            location[1],
            location[0] + webView.width,
            location[1] + webView.height
        )
        val source = try {
            Bitmap.createBitmap(sourceRect.width(), sourceRect.height(), Bitmap.Config.ARGB_8888)
        } catch (_: Exception) {
            frameInFlight.set(false)
            return
        }

        PixelCopy.request(window, sourceRect, source, { result ->
            if (result != PixelCopy.SUCCESS) {
                source.recycle()
                frameInFlight.set(false)
                return@request
            }

            val scaled = try {
                Bitmap.createScaledBitmap(source, 240, 135, true)
            } catch (_: Exception) {
                source.recycle()
                frameInFlight.set(false)
                return@request
            }
            source.recycle()

            network.execute {
                try {
                    val output = ByteArrayOutputStream()
                    scaled.compress(Bitmap.CompressFormat.JPEG, 38, output)
                    val jpeg = output.toByteArray()
                    scaled.recycle()
                    if (jpeg.size > 48 * 1024) {
                        throw IllegalStateException("Кадр больше лимита 48 КБ")
                    }
                    postJpeg(targetBase + "/api/video/frame", jpeg)
                } catch (e: Exception) {
                    ui.post {
                        if (streaming) status("Кадр не отправлен: " + (e.message ?: "ошибка сети"))
                    }
                } finally {
                    frameInFlight.set(false)
                }
            }
        }, ui)
    }

    private fun deviceBaseUrl(): String? {
        val result = deviceBaseUrlFromField()
        if (result.isBlank()) {
            status("Введи IP стика, например 192.168.4.1")
            return null
        }
        return result
    }

    private fun deviceBaseUrlFromField(): String {
        var host = stickInput.text.toString().trim()
        host = host.removePrefix("http://").removePrefix("https://").trimEnd('/')
        return if (host.isBlank()) "" else "http://" + host
    }

    private fun postForm(url: String, values: Map<String, String>) {
        val body = values.entries.joinToString("&") {
            URLEncoder.encode(it.key, "UTF-8") + "=" + URLEncoder.encode(it.value, "UTF-8")
        }
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 3500
            readTimeout = 3500
            doOutput = true
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
            setFixedLengthStreamingMode(body.toByteArray(Charsets.UTF_8).size)
        }
        try {
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            if (code !in 200..299) throw IllegalStateException("HTTP " + code)
        } finally {
            connection.disconnect()
        }
    }

    private fun postJpeg(url: String, jpeg: ByteArray) {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 2200
            readTimeout = 2200
            doOutput = true
            setRequestProperty("Content-Type", "image/jpeg")
            setFixedLengthStreamingMode(jpeg.size)
        }
        try {
            connection.outputStream.use { it.write(jpeg) }
            val code = connection.responseCode
            if (code !in 200..299) throw IllegalStateException("Stick HTTP " + code)
        } finally {
            connection.disconnect()
        }
    }

    private fun status(message: String) {
        statusText.text = message
    }

    private fun makeInput(hintText: String, initial: String): EditText {
        return EditText(this).apply {
            hint = hintText
            setText(initial)
            textSize = 13f
            setTextColor(Color.WHITE)
            setHintTextColor(Color.rgb(105, 129, 151))
            setSingleLine(true)
            setPadding(dp(12), 0, dp(12), 0)
            setBackgroundColor(Color.rgb(22, 32, 46))
        }
    }

    private fun makeButton(label: String, action: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 11f
            isAllCaps = false
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.rgb(31, 83, 117))
            setOnClickListener { action() }
        }
    }

    private fun sizedInput(): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(44)
        ).apply {
            topMargin = dp(4)
            bottomMargin = dp(4)
        }
    }

    private fun matchWrap() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
    )

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    override fun onPause() {
        super.onPause()
        if (streaming) {
            streaming = false
            ui.removeCallbacks(captureLoop)
        }
    }

    override fun onDestroy() {
        streaming = false
        ui.removeCallbacks(captureLoop)
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
        network.shutdown()
        super.onDestroy()
    }
}

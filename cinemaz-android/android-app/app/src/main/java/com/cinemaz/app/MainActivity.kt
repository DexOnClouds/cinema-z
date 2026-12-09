package com.cinemaz.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.cinemaz.app.player.Media3PlayerController
import com.cinemaz.app.sync.SyncController
import com.cinemaz.app.ui.CinemaZApp

class MainActivity : ComponentActivity() {
    private lateinit var player: Media3PlayerController
    private lateinit var sync: SyncController

    private val pickMovieLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            try {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_: SecurityException) {
            }
            val name = player.loadUriPaused(uri)
            if (name != null) {
                sync.onFileSelected(uri, name)
            }
        }
    }

    private val pickSubtitleLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            player.addExternalSubtitle(uri)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        player = Media3PlayerController(applicationContext)
        player.ensureInitialized()
        sync = SyncController(applicationContext, player)

        setContent {
            CinemaZApp(
                player = player,
                sync = sync,
                onPickMovie = { pickMovieLauncher.launch(arrayOf("video/*", "*/*")) },
                onPickSubtitle = { pickSubtitleLauncher.launch(arrayOf("*/*")) },
                onSetLandscape = { landscape ->
                    requestedOrientation = if (landscape) {
                        ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    } else {
                        ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                    applyImmersiveMode(landscape)
                }
            )
        }
    }

    private fun applyImmersiveMode(enabled: Boolean) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (enabled) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    override fun onDestroy() {
        sync.destroy()
        player.destroy()
        super.onDestroy()
    }
}
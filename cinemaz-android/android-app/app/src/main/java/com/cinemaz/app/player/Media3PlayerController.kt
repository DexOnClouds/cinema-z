package com.cinemaz.app.player

import android.content.Context
import android.graphics.Typeface
import android.net.Uri
import android.provider.OpenableColumns
import android.util.TypedValue
import androidx.annotation.OptIn
import androidx.core.content.res.ResourcesCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import com.cinemaz.app.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

enum class SubtitleStyle { NORMAL, NETFLIX, YELLOW }
enum class CropMode { FIT, FILL, CINEMA }

data class MediaTrack(
    val groupIndex: Int,
    val trackIndex: Int,
    val type: String,
    val title: String,
    val lang: String,
    val selected: Boolean
)

data class PlayerUiState(
    val isReady: Boolean = false,
    val isLoaded: Boolean = false,
    val isPlaying: Boolean = false,
    val currentTime: Double = 0.0,
    val duration: Double = 0.0,
    val aspectRatio: Double = 16.0 / 9.0,
    val filename: String? = null,
    val audioTracks: List<MediaTrack> = emptyList(),
    val subtitleTracks: List<MediaTrack> = emptyList(),
    val subtitleStyle: SubtitleStyle = SubtitleStyle.NORMAL,
    val subtitleBottomFraction: Float = 0.08f,
    val cropMode: CropMode = CropMode.FIT
)

@OptIn(UnstableApi::class)
class Media3PlayerController(private val appContext: Context) {
    private val prefs = appContext.getSharedPreferences("cinemaz_prefs", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _state = MutableStateFlow(
        PlayerUiState(
            subtitleStyle = runCatching {
                SubtitleStyle.valueOf(prefs.getString("sub_style", "NORMAL") ?: "NORMAL")
            }.getOrDefault(SubtitleStyle.NORMAL),
            subtitleBottomFraction = prefs.getFloat("sub_bottom_fraction", 0.08f).coerceIn(0.05f, 0.32f)
        )
    )
    val state: StateFlow<PlayerUiState> = _state.asStateFlow()

    private var exoPlayer: ExoPlayer? = null
    private var playerView: PlayerView? = null
    private var currentUri: Uri? = null
    private val externalSubtitles = mutableListOf<MediaItem.SubtitleConfiguration>()
    private var lastSpeed = 1.0f
    private var inTheaterMode = true
    private var positionJob: Job? = null

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            _state.update { it.copy(isPlaying = isPlaying) }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            val player = exoPlayer ?: return
            if (playbackState == Player.STATE_READY) {
                val durMs = player.duration
                val durSecs = if (durMs != C.TIME_UNSET && durMs > 0L) durMs / 1000.0 else 0.0
                _state.update {
                    it.copy(
                        duration = durSecs,
                        isLoaded = true
                    )
                }
            } else if (playbackState == Player.STATE_ENDED) {
                _state.update { it.copy(isPlaying = false) }
            }
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width > 0 && videoSize.height > 0) {
                val ar = (videoSize.width.toDouble() * videoSize.pixelWidthHeightRatio.toDouble()) /
                    videoSize.height.toDouble()
                if (ar > 0.2) {
                    _state.update { it.copy(aspectRatio = ar.coerceIn(0.4, 3.5)) }
                }
            }
        }

        override fun onTracksChanged(tracks: Tracks) {
            refreshTracksFrom(tracks)
            applySubtitleStyle(_state.value.subtitleStyle)
            applySubtitlePosition(_state.value.subtitleBottomFraction)
        }
    }

    fun ensureInitialized() {
        if (exoPlayer != null) return
        val player = ExoPlayer.Builder(appContext).build().apply {
            addListener(listener)
            playWhenReady = false
        }
        exoPlayer = player
        playerView?.let { attachPlayerView(it) }
        startPositionPolling()
        _state.update { it.copy(isReady = true) }
    }

    fun attachPlayerView(view: PlayerView) {
        playerView = view
        view.useController = false
        view.player = exoPlayer
        applyCrop(if (inTheaterMode) CropMode.FIT else _state.value.cropMode)
        applySubtitleStyle(_state.value.subtitleStyle)
        applySubtitlePosition(_state.value.subtitleBottomFraction)
    }

    private fun startPositionPolling() {
        positionJob?.cancel()
        positionJob = scope.launch {
            while (isActive) {
                val player = exoPlayer
                if (player != null && _state.value.isLoaded) {
                    val posMs = player.currentPosition.coerceAtLeast(0L)
                    val durMs = player.duration
                    val durSecs = if (durMs != C.TIME_UNSET && durMs > 0L) durMs / 1000.0 else _state.value.duration
                    _state.update {
                        it.copy(
                            currentTime = posMs / 1000.0,
                            duration = durSecs
                        )
                    }
                }
                delay(200)
            }
        }
    }

    fun resolveDisplayName(uri: Uri): String {
        appContext.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) {
                return cursor.getString(idx) ?: "video"
            }
        }
        return uri.lastPathSegment ?: "video"
    }

    fun loadUriPaused(uri: Uri): String? {
        ensureInitialized()
        val player = exoPlayer ?: return null
        val name = resolveDisplayName(uri)
        currentUri = uri
        externalSubtitles.clear()

        setSpeed(1.0f)
        applyCrop(CropMode.FIT)
        player.playWhenReady = false
        player.setMediaItem(MediaItem.fromUri(uri))
        player.prepare()

        _state.update {
            it.copy(
                isLoaded = true,
                isPlaying = false,
                currentTime = 0.0,
                duration = 0.0,
                filename = name
            )
        }
        return name
    }

    fun togglePlay(): Boolean {
        if (!_state.value.isLoaded) return false
        val player = exoPlayer ?: return false
        val nextPlaying = !player.playWhenReady
        if (!nextPlaying) {
            setSpeed(1.0f)
        }
        player.playWhenReady = nextPlaying
        _state.update { it.copy(isPlaying = nextPlaying) }
        return nextPlaying
    }

    fun pause() {
        if (!_state.value.isLoaded) return
        val player = exoPlayer ?: return
        player.playWhenReady = false
        setSpeed(1.0f)
        _state.update { it.copy(isPlaying = false) }
    }

    fun seekTo(seconds: Double): Double {
        if (!_state.value.isLoaded) return 0.0
        val player = exoPlayer ?: return 0.0
        val dur = _state.value.duration
        val clamped = max(0.0, min(seconds, if (dur > 0) dur else seconds))
        player.seekTo((clamped * 1000.0).toLong())
        _state.update { it.copy(currentTime = clamped) }
        return clamped
    }

    fun seekBy(delta: Double): Double {
        return seekTo(_state.value.currentTime + delta)
    }

    fun applyRemotePlay(pos: Double) {
        if (!_state.value.isLoaded) return
        val player = exoPlayer ?: return
        if (abs(_state.value.currentTime - pos) > 0.3) {
            seekTo(pos)
        }
        setSpeed(1.0f)
        player.playWhenReady = true
        _state.update { it.copy(isPlaying = true) }
    }

    fun applyRemotePause(pos: Double) {
        if (!_state.value.isLoaded) return
        val player = exoPlayer ?: return
        player.playWhenReady = false
        setSpeed(1.0f)
        if (abs(_state.value.currentTime - pos) > 0.35) {
            seekTo(pos)
        }
        _state.update { it.copy(isPlaying = false) }
    }

    fun setSpeed(speed: Float) {
        if (abs(lastSpeed - speed) < 0.005f) return
        lastSpeed = speed
        exoPlayer?.setPlaybackParameters(PlaybackParameters(speed))
    }

    fun setSpeed(speed: Double) {
        setSpeed(speed.toFloat())
    }

    fun selectAudio(track: MediaTrack) {
        val player = exoPlayer ?: return
        val groups = player.currentTracks.groups
        val group = groups.getOrNull(track.groupIndex) ?: return
        player.trackSelectionParameters = player.trackSelectionParameters
            .buildUpon()
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, track.trackIndex))
            .build()
    }

    fun selectSubtitle(track: MediaTrack?) {
        val player = exoPlayer ?: return
        if (track == null) {
            player.trackSelectionParameters = player.trackSelectionParameters
                .buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                .build()
            return
        }
        val group = player.currentTracks.groups.getOrNull(track.groupIndex) ?: return
        player.trackSelectionParameters = player.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, track.trackIndex))
            .build()
    }

    fun addExternalSubtitle(uri: Uri) {
        val player = exoPlayer ?: return
        val mediaUri = currentUri ?: return
        val subName = resolveDisplayName(uri)
        val mime = when {
            subName.endsWith(".vtt", ignoreCase = true) -> MimeTypes.TEXT_VTT
            subName.endsWith(".ass", ignoreCase = true) ||
                subName.endsWith(".ssa", ignoreCase = true) -> MimeTypes.TEXT_SSA
            else -> MimeTypes.APPLICATION_SUBRIP
        }

        val config = MediaItem.SubtitleConfiguration.Builder(uri)
            .setMimeType(mime)
            .setLanguage("ext")
            .setLabel(subName)
            .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
            .build()
        externalSubtitles.add(config)

        val wasPlaying = player.playWhenReady
        val posMs = player.currentPosition.coerceAtLeast(0L)
        val updatedItem = MediaItem.Builder()
            .setUri(mediaUri)
            .setSubtitleConfigurations(externalSubtitles.toList())
            .build()

        player.trackSelectionParameters = player.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .build()
        player.setMediaItem(updatedItem, posMs)
        player.prepare()
        player.playWhenReady = wasPlaying
    }

    fun setSubtitleStyle(style: SubtitleStyle) {
        prefs.edit().putString("sub_style", style.name).apply()
        applySubtitleStyle(style)
        _state.update { it.copy(subtitleStyle = style) }
    }

    fun stepSubtitlePosition(deltaFraction: Float) {
        val next = (_state.value.subtitleBottomFraction + deltaFraction).coerceIn(0.05f, 0.32f)
        prefs.edit().putFloat("sub_bottom_fraction", next).apply()
        applySubtitlePosition(next)
        _state.update { it.copy(subtitleBottomFraction = next) }
    }

    fun setCropMode(mode: CropMode) {
        if (!inTheaterMode) {
            applyCrop(mode)
        }
        _state.update { it.copy(cropMode = mode) }
    }

    fun syncCropForView(inTheater: Boolean) {
        inTheaterMode = inTheater
        applyCrop(if (inTheater) CropMode.FIT else _state.value.cropMode)
    }

    private fun applyCrop(mode: CropMode) {
        val view = playerView ?: return
        view.resizeMode = when (mode) {
            CropMode.FIT -> AspectRatioFrameLayout.RESIZE_MODE_FIT
            CropMode.FILL, CropMode.CINEMA -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        }
    }

    private fun applySubtitleStyle(style: SubtitleStyle) {
        val subView = playerView?.subtitleView ?: return
        subView.setViewType(SubtitleView.VIEW_TYPE_CANVAS)
        subView.setApplyEmbeddedStyles(false)
        subView.setApplyEmbeddedFontSizes(false)
        subView.setFixedTextSize(
            TypedValue.COMPLEX_UNIT_SP,
            if (style == SubtitleStyle.NETFLIX) 17.5f else 19f
        )

        val netflixTypeface = runCatching {
            ResourcesCompat.getFont(appContext, R.font.jetbrains_mono)
        }.getOrNull() ?: Typeface.MONOSPACE

        val captionStyle = when (style) {
            SubtitleStyle.NORMAL -> CaptionStyleCompat(
                0xFFFFFFFF.toInt(),
                0x00000000,
                0x00000000,
                CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                0xAA000000.toInt(),
                Typeface.SANS_SERIF
            )
            SubtitleStyle.NETFLIX -> CaptionStyleCompat(
                0xFFFFFFFF.toInt(),
                0xBA08080A.toInt(),
                0x00000000,
                CaptionStyleCompat.EDGE_TYPE_NONE,
                0x00000000,
                netflixTypeface
            )
            SubtitleStyle.YELLOW -> CaptionStyleCompat(
                0xFFFCE86C.toInt(),
                0x00000000,
                0x00000000,
                CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                0x94000000.toInt(),
                Typeface.create("sans-serif-medium", Typeface.NORMAL)
            )
        }
        subView.setStyle(captionStyle)
    }

    private fun applySubtitlePosition(fraction: Float) {
        playerView?.subtitleView?.setBottomPaddingFraction(fraction)
    }

    private fun refreshTracksFrom(tracks: Tracks) {
        val audio = mutableListOf<MediaTrack>()
        val subs = mutableListOf<MediaTrack>()

        tracks.groups.forEachIndexed { groupIdx, group ->
            val trackType = group.type
            if (trackType != C.TRACK_TYPE_AUDIO && trackType != C.TRACK_TYPE_TEXT) return@forEachIndexed
            val typeStr = if (trackType == C.TRACK_TYPE_AUDIO) "audio" else "sub"

            for (i in 0 until group.length) {
                if (!group.isTrackSupported(i)) continue
                val format = group.getTrackFormat(i)
                val lang = format.language?.takeIf { it.isNotBlank() } ?: "und"
                val label = format.label?.takeIf { it.isNotBlank() }
                    ?: if (lang != "und") lang.uppercase() else "Track ${i + 1}"
                val item = MediaTrack(
                    groupIndex = groupIdx,
                    trackIndex = i,
                    type = typeStr,
                    title = label,
                    lang = lang,
                    selected = group.isTrackSelected(i)
                )
                if (trackType == C.TRACK_TYPE_AUDIO) audio.add(item) else subs.add(item)
            }
        }
        _state.update { it.copy(audioTracks = audio, subtitleTracks = subs) }
    }

    fun destroy() {
        positionJob?.cancel()
        scope.cancel()
        exoPlayer?.removeListener(listener)
        exoPlayer?.release()
        exoPlayer = null
        playerView = null
    }
}

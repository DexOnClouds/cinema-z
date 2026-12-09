package com.cinemaz.app.ui

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.AudioManager
import android.view.LayoutInflater
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.ui.PlayerView
import com.cinemaz.app.R
import com.cinemaz.app.player.CropMode
import com.cinemaz.app.player.Media3PlayerController
import com.cinemaz.app.player.PlayerUiState
import com.cinemaz.app.player.SubtitleStyle
import com.cinemaz.app.sync.LastSession
import com.cinemaz.app.sync.RoomListing
import com.cinemaz.app.sync.RoomStatus
import com.cinemaz.app.sync.SyncController
import com.cinemaz.app.sync.SyncUiState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

enum class ViewMode { HOME, THEATER, PLAYING }

@Composable
fun CinemaZApp(
    player: Media3PlayerController,
    sync: SyncController,
    onPickMovie: () -> Unit,
    onPickSubtitle: () -> Unit,
    onSetLandscape: (Boolean) -> Unit
) {
    val playerState by player.state.collectAsState()
    val syncState by sync.state.collectAsState()
    val scope = rememberCoroutineScope()

    var viewMode by remember { mutableStateOf(ViewMode.HOME) }
    var showRoomModal by remember { mutableStateOf(false) }
    var modalTab by remember { mutableStateOf(0) }
    var isExpanding by remember { mutableStateOf(false) }
    var isReturning by remember { mutableStateOf(false) }

    // Transition to Theater Lobby when first movie is loaded
    LaunchedEffect(playerState.isLoaded, playerState.filename) {
        if (playerState.isLoaded && viewMode == ViewMode.HOME) {
            viewMode = ViewMode.THEATER
        }
    }

    // Pass duration to Rust for BLAKE3 + runtime verification
    LaunchedEffect(playerState.duration) {
        if (playerState.duration > 0.5) {
            sync.onDurationKnown(playerState.duration)
        }
    }

    // Enforce FIT in Theater, allow custom crop + landscape in Expanded Player
    LaunchedEffect(viewMode) {
        when (viewMode) {
            ViewMode.THEATER -> {
                player.syncCropForView(true)
                onSetLandscape(false)
            }
            ViewMode.PLAYING -> {
                player.syncCropForView(false)
                onSetLandscape(true)
            }
            ViewMode.HOME -> onSetLandscape(false)
        }
    }

    val mismatchBlocked = syncState.peerConnected && syncState.fileMatched == false
    LaunchedEffect(mismatchBlocked) {
        if (mismatchBlocked && viewMode == ViewMode.PLAYING) {
            viewMode = ViewMode.THEATER
        }
    }

    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = CinemaRed,
            background = CinemaDark,
            surface = Color(0xFF120F15),
            onPrimary = Color.White,
            onBackground = Color.White,
            onSurface = Color.White
        ),
        typography = CinemaTypography
    ) {
        CinemaZAppContent(
            player = player,
            playerState = playerState,
            sync = sync,
            syncState = syncState,
            viewMode = viewMode,
            onViewModeChange = { viewMode = it },
            showRoomModal = showRoomModal,
            onShowRoomModalChange = { showRoomModal = it },
            modalTab = modalTab,
            onModalTabChange = { modalTab = it },
            isExpanding = isExpanding,
            isReturning = isReturning,
            mismatchBlocked = mismatchBlocked,
            onPickMovie = onPickMovie,
            onPickSubtitle = onPickSubtitle,
            expandToPlayer = {
                if (!mismatchBlocked && !isExpanding) {
                    scope.launch {
                        isExpanding = true
                        delay(280)
                        viewMode = ViewMode.PLAYING
                        isExpanding = false
                    }
                }
            },
            returnToLobby = {
                if (!isReturning) {
                    scope.launch {
                        isReturning = true
                        delay(220)
                        viewMode = ViewMode.THEATER
                        isReturning = false
                    }
                }
            }
        )
    }
}

@Composable
private fun CinemaZAppContent(
    player: Media3PlayerController,
    playerState: PlayerUiState,
    sync: SyncController,
    syncState: SyncUiState,
    viewMode: ViewMode,
    onViewModeChange: (ViewMode) -> Unit,
    showRoomModal: Boolean,
    onShowRoomModalChange: (Boolean) -> Unit,
    modalTab: Int,
    onModalTabChange: (Int) -> Unit,
    isExpanding: Boolean,
    isReturning: Boolean,
    mismatchBlocked: Boolean,
    onPickMovie: () -> Unit,
    onPickSubtitle: () -> Unit,
    expandToPlayer: () -> Unit,
    returnToLobby: () -> Unit
) {

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CinemaDark)
    ) {
        // Persistent Media3 TextureView surface behind Theater & Expanded Player
        if (viewMode != ViewMode.HOME) {
            val theaterScale by animateFloatAsState(
                targetValue = if (isExpanding) 2.15f else 1f,
                animationSpec = tween(durationMillis = 280, easing = FastOutLinearInEasing),
                label = "theaterExpandScale"
            )
            val playerScale by animateFloatAsState(
                targetValue = when {
                    isReturning -> 0.72f
                    viewMode == ViewMode.PLAYING && playerState.cropMode == CropMode.CINEMA -> 1.32f
                    else -> 1f
                },
                animationSpec = if (isReturning) {
                    tween(durationMillis = 220, easing = LinearOutSlowInEasing)
                } else {
                    spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow)
                },
                label = "playerScale"
            )

            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(if (viewMode == ViewMode.PLAYING) Color.Black else Color.Transparent),
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = if (viewMode == ViewMode.THEATER) {
                        Modifier
                            .fillMaxWidth(0.92f)
                            .aspectRatio(playerState.aspectRatio.toFloat().coerceIn(0.6f, 3.0f))
                            .offset(y = (-68).dp)
                            .graphicsLayer {
                                scaleX = theaterScale
                                scaleY = theaterScale
                            }
                            .clip(RoundedCornerShape(if (isExpanding) 0.dp else 16.dp))
                            .border(
                                1.dp,
                                if (playerState.isPlaying || isExpanding) Color.Transparent
                                else Color.White.copy(alpha = 0.24f),
                                RoundedCornerShape(16.dp)
                            )
                    } else {
                        Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                scaleX = playerScale
                                scaleY = playerScale
                            }
                    }
                ) {
                    AndroidView(
                        factory = { ctx ->
                            val pv = LayoutInflater.from(ctx)
                                .inflate(R.layout.media3_player_view, null) as PlayerView
                            player.attachPlayerView(pv)
                            pv
                        },
                        update = { pv ->
                            player.attachPlayerView(pv)
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
        }

        when (viewMode) {
            ViewMode.HOME -> HomeScreen(
                syncState = syncState,
                onPickMovie = onPickMovie,
                onRename = { sync.renameUser(it) },
                onCreateRoom = {
                    onModalTabChange(0)
                    onShowRoomModalChange(true)
                },
                onJoinRoom = {
                    onModalTabChange(1)
                    onShowRoomModalChange(true)
                }
            )

            ViewMode.THEATER -> TheaterLobbyOverlay(
                playerState = playerState,
                syncState = syncState,
                mismatchBlocked = mismatchBlocked,
                isExpanding = isExpanding,
                onRename = { sync.renameUser(it) },
                onTogglePlay = { sync.syncTogglePlay() },
                onPickMovie = onPickMovie,
                onOpenRoom = {
                    onModalTabChange(0)
                    onShowRoomModalChange(true)
                },
                onExpand = expandToPlayer,
                onToggleChat = { sync.toggleChat() }
            )

            ViewMode.PLAYING -> ExpandedPlayerOverlay(
                player = player,
                playerState = playerState,
                sync = sync,
                syncState = syncState,
                onBackToLobby = returnToLobby,
                onPickSubtitle = onPickSubtitle,
                onOpenRoom = { onShowRoomModalChange(true) }
            )
        }

        // Floating Whisper Stack (2-3 recent messages) + Typing Bubble on the right
        AnimatedVisibility(
            visible = (syncState.whispers.isNotEmpty() || syncState.peerTyping) && !syncState.chatOpen && viewMode != ViewMode.HOME,
            enter = fadeIn(spring()) + scaleIn(initialScale = 0.94f),
            exit = fadeOut(tween(220)) + scaleOut(targetScale = 0.94f),
            modifier = Modifier
                .align(Alignment.TopEnd)
                .statusBarsPadding()
                .padding(top = 58.dp, end = 16.dp)
        ) {
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(7.dp),
                modifier = Modifier.widthIn(max = 270.dp)
            ) {
                syncState.whispers.forEach { whisper ->
                    LiquidGlassBox(
                        shape = RoundedCornerShape(
                            topStart = 18.dp,
                            topEnd = 18.dp,
                            bottomStart = 18.dp,
                            bottomEnd = 6.dp
                        ),
                        fill = LiquidGlassFillStrong,
                        modifier = Modifier.clickable { sync.toggleChat(true) }
                    ) {
                        Column(Modifier.padding(horizontal = 13.dp, vertical = 9.dp)) {
                            Text(
                                text = whisper.sender,
                                color = CinemaRed,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = whisper.text,
                                color = Color.White,
                                fontSize = 12.5.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                if (syncState.peerTyping) {
                    TypingBubblePill(
                        peerName = syncState.peerName ?: "Friend",
                        onClick = { sync.toggleChat(true) }
                    )
                }
            }
        }

        // Ephemeral Chat Drawer
        AnimatedVisibility(
            visible = syncState.chatOpen && viewMode != ViewMode.HOME,
            enter = fadeIn(tween(200)),
            exit = fadeOut(tween(180)),
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .padding(16.dp)
                .statusBarsPadding()
                .navigationBarsPadding()
        ) {
            EphemeralChatSheet(
                syncState = syncState,
                onSend = { sync.sendChatMessage(it) },
                onTyping = { sync.sendTypingStatus(it) },
                onClose = { sync.toggleChat(false) }
            )
        }

        // Persistent or Timed Sync / Mismatch Toast
        AnimatedVisibility(
            visible = syncState.notification != null,
            enter = fadeIn(tween(200)),
            exit = fadeOut(tween(200)),
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(top = 14.dp)
        ) {
            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                fill = if (mismatchBlocked) Color(0xCC5F1111) else LiquidGlassFillStrong
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(CinemaRed)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = syncState.notification.orEmpty(),
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium
                    )
                    if (mismatchBlocked) {
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = "Choose File",
                            color = CinemaRed,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(Color.White.copy(alpha = 0.14f))
                                .clickable(onClick = onPickMovie)
                                .padding(horizontal = 10.dp, vertical = 4.dp)
                        )
                    }
                }
            }
        }

        if (showRoomModal) {
            WatchTogetherModal(
                syncState = syncState,
                initialTab = modalTab,
                onListRooms = { sync.listActiveRooms() },
                onHost = { pin ->
                    sync.hostRoom(pin) {
                        onShowRoomModalChange(false)
                        onViewModeChange(ViewMode.THEATER)
                    }
                },
                onJoin = { ticket, pin, roomName, hostName ->
                    sync.joinRoom(ticket, pin, roomName, hostName) {
                        onShowRoomModalChange(false)
                        onViewModeChange(ViewMode.THEATER)
                    }
                },
                onLeave = {
                    sync.leave()
                    onShowRoomModalChange(false)
                },
                onPickMovie = onPickMovie,
                onDismiss = { onShowRoomModalChange(false) }
            )
        }

        val pendingResume = syncState.pendingResume
        if (pendingResume != null && !showRoomModal) {
            ResumeRoomDialog(
                session = pendingResume,
                onConfirm = {
                    sync.resumeSession {
                        onViewModeChange(ViewMode.THEATER)
                    }
                },
                onDismiss = { sync.dismissResume() }
            )
        }
    }
}

@Composable
private fun HomeScreen(
    syncState: SyncUiState,
    onPickMovie: () -> Unit,
    onRename: (String) -> Unit,
    onCreateRoom: () -> Unit,
    onJoinRoom: () -> Unit
) {
    var editingName by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
        StarfieldBackdrop()

        // Top bar: Brand + Editable Username Pill
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 20.dp, vertical = 14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .clip(CircleShape)
                        .background(CinemaRed)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = "CinemaZ",
                    color = Color.White,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.4.sp
                )
            }

            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                modifier = Modifier.clickable { editingName = true }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Person,
                        contentDescription = null,
                        tint = CinemaRed,
                        modifier = Modifier.size(15.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = syncState.localName,
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        }

        // Center 3D Liquid-Glass Folder
        Column(
            modifier = Modifier
                .align(Alignment.Center)
                .padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            LiquidGlassFolderButton(onClick = onPickMovie)
            Spacer(Modifier.height(20.dp))
            Text(
                text = "Select a movie file",
                color = Color.White,
                fontFamily = CinemaSerif,
                fontSize = 23.sp,
                fontWeight = FontWeight.Medium
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Local full-quality • Zero server • P2P sync",
                color = Color.White.copy(alpha = 0.56f),
                fontFamily = CinemaSerif,
                fontStyle = androidx.compose.ui.text.font.FontStyle.Italic,
                fontSize = 14.sp
            )
        }

        // Bottom Create & Join Room Icon Buttons
        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 26.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                modifier = Modifier.clickable(onClick = onCreateRoom)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AddCircleOutline,
                        contentDescription = "Create Room",
                        tint = CinemaRed,
                        modifier = Modifier.size(19.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Create",
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                modifier = Modifier.clickable(onClick = onJoinRoom)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Login,
                        contentDescription = "Join Room",
                        tint = CinemaRed,
                        modifier = Modifier.size(19.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Join",
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
    }

    if (editingName) {
        RenameDialog(
            currentName = syncState.localName,
            onSave = {
                onRename(it)
                editingName = false
            },
            onDismiss = { editingName = false }
        )
    }
}

@Composable
private fun TheaterLobbyOverlay(
    playerState: PlayerUiState,
    syncState: SyncUiState,
    mismatchBlocked: Boolean,
    isExpanding: Boolean,
    onRename: (String) -> Unit,
    onTogglePlay: () -> Unit,
    onPickMovie: () -> Unit,
    onOpenRoom: () -> Unit,
    onExpand: () -> Unit,
    onToggleChat: () -> Unit
) {
    var editingName by remember { mutableStateOf(false) }
    var touchWake by remember { mutableStateOf(false) }
    var countdown by remember { mutableStateOf<Int?>(null) }
    var wasBothReady by remember { mutableStateOf(false) }

    val inRoom = syncState.status != RoomStatus.IDLE
    val selfReady = playerState.isLoaded
    val peerReady = syncState.peerConnected && syncState.peerFileName != null
    val bothReady = inRoom && selfReady && peerReady && !mismatchBlocked
    val showGetReady = inRoom && !mismatchBlocked && (!selfReady || !peerReady)

    LaunchedEffect(bothReady) {
        if (!bothReady) {
            wasBothReady = false
            countdown = null
        } else if (!wasBothReady && !playerState.isPlaying) {
            wasBothReady = true
            countdown = 3
            delay(850)
            countdown = 2
            delay(850)
            countdown = 1
            delay(850)
            countdown = null
            if (syncState.role == "host" && !playerState.isPlaying) {
                onTogglePlay()
            }
        }
    }

    LaunchedEffect(playerState.isPlaying) {
        if (playerState.isPlaying && countdown != null) {
            countdown = null
        }
    }

    LaunchedEffect(touchWake, playerState.isPlaying) {
        if (touchWake && playerState.isPlaying) {
            delay(2400)
            touchWake = false
        }
    }

    val lightsOff = playerState.isPlaying && !touchWake
    val hudAlpha by animateFloatAsState(
        targetValue = if (lightsOff || isExpanding) 0f else 1f,
        animationSpec = tween(360),
        label = "lobbyHudAlpha"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(playerState.isPlaying) {
                detectTapGestures(
                    onTap = {
                        if (playerState.isPlaying) {
                            touchWake = !touchWake
                        }
                    }
                )
            }
    ) {
        // Top row: truncated filename (left) + Room status pill (right)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .alpha(hudAlpha),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            LiquidGlassBox(shape = RoundedCornerShape(50)) {
                Text(
                    text = truncateTitle(playerState.filename, 14),
                    color = Color.White.copy(alpha = 0.85f),
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                )
            }

            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                modifier = Modifier.clickable(onClick = onOpenRoom)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(
                                when {
                                    mismatchBlocked -> CinemaRed
                                    syncState.peerConnected -> Color(0xFF22C55E)
                                    syncState.status == RoomStatus.HOSTING -> Color(0xFFF59E0B)
                                    else -> Color.White.copy(alpha = 0.45f)
                                }
                            )
                    )
                    Spacer(Modifier.width(7.dp))
                    Text(
                        text = when {
                            mismatchBlocked -> "File Mismatch"
                            syncState.peerConnected -> "Synced • ${syncState.rttMs}ms"
                            syncState.status == RoomStatus.HOSTING -> "Waiting..."
                            else -> "Solo Theater"
                        },
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        }

        // Center movie frame tap target (Get Ready / Countdown / Play-Pause / Expand)
        Box(
            modifier = Modifier
                .align(Alignment.Center)
                .fillMaxWidth(0.92f)
                .aspectRatio(playerState.aspectRatio.toFloat().coerceIn(0.6f, 3.0f))
                .offset(y = (-68).dp)
                .clickable(enabled = !showGetReady && countdown == null) {
                    if (lightsOff) touchWake = true else onExpand()
                },
            contentAlignment = Alignment.Center
        ) {
            if (showGetReady && !isExpanding) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xD60A080C))
                        .padding(horizontal = 20.dp, vertical = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = "Please get ready",
                        color = Color.White,
                        fontFamily = CinemaSerif,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Medium
                    )
                    syncState.roomName?.let { rName ->
                        Text(
                            text = rName,
                            color = Color.White.copy(alpha = 0.56f),
                            fontFamily = CinemaSerif,
                            fontStyle = androidx.compose.ui.text.font.FontStyle.Italic,
                            fontSize = 12.sp
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    ReadyStatusRow(
                        label = "${syncState.localName} (You)",
                        statusText = if (selfReady) "Ready" else "Not Ready",
                        isReady = selfReady
                    )
                    Spacer(Modifier.height(5.dp))
                    ReadyStatusRow(
                        label = if (syncState.peerConnected) (syncState.peerName ?: "Friend") else "Waiting for friend",
                        statusText = when {
                            !syncState.peerConnected -> "Waiting..."
                            peerReady -> "Ready"
                            else -> "Not Ready"
                        },
                        isReady = peerReady
                    )
                    if (!selfReady) {
                        Spacer(Modifier.height(10.dp))
                        Button(
                            onClick = onPickMovie,
                            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 6.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = CinemaRed),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.FolderOpen,
                                contentDescription = null,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text("Select Movie", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            } else if (countdown != null && !isExpanding) {
                val digitScale by animateFloatAsState(
                    targetValue = 1f,
                    animationSpec = spring(dampingRatio = 0.55f, stiffness = 360f),
                    label = "countdownScale"
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.68f)),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = countdown.toString(),
                        color = Color.White,
                        fontFamily = CinemaSerif,
                        fontSize = 76.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.graphicsLayer(
                            scaleX = digitScale,
                            scaleY = digitScale
                        )
                    )
                }
            } else {
                AnimatedVisibility(
                    visible = !playerState.isPlaying && !isExpanding,
                    enter = fadeIn(tween(220)) + scaleIn(initialScale = 0.88f),
                    exit = fadeOut(tween(180)) + scaleOut(targetScale = 0.88f)
                ) {
                    LiquidGlassBox(
                        shape = CircleShape,
                        fill = Color(0x9E140E14),
                        modifier = Modifier
                            .size(64.dp)
                            .clickable(onClick = onTogglePlay)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Pause,
                            contentDescription = "Paused",
                            tint = Color.White,
                            modifier = Modifier.size(32.dp)
                        )
                    }
                }
            }
        }

        // Two red velvet cinema chairs + bottom action dock
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(26.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                VelvetCinemaChair(
                    seatLabel = "You",
                    occupantName = syncState.localName,
                    isSelf = true,
                    dimmed = lightsOff,
                    onClick = { if (!lightsOff) editingName = true }
                )
                VelvetCinemaChair(
                    seatLabel = "Add Friend",
                    occupantName = if (syncState.peerConnected) (syncState.peerName ?: "Friend") else null,
                    isSelf = false,
                    dimmed = lightsOff,
                    onClick = { if (!lightsOff) onOpenRoom() }
                )
            }

            Spacer(Modifier.height(16.dp))

            AnimatedVisibility(
                visible = !lightsOff && !isExpanding,
                enter = fadeIn(tween(240)),
                exit = fadeOut(tween(240))
            ) {
                LiquidGlassBox(shape = RoundedCornerShape(50)) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        GlassIconPill(
                            icon = if (playerState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            label = if (playerState.isPlaying) "Pause" else "Play",
                            accent = !mismatchBlocked,
                            onClick = onTogglePlay
                        )
                        GlassIconPill(
                            icon = Icons.Rounded.Fullscreen,
                            label = "Expand",
                            onClick = onExpand
                        )
                        GlassIconPill(
                            icon = Icons.Rounded.FolderOpen,
                            label = "File",
                            onClick = onPickMovie
                        )
                        if (syncState.peerConnected) {
                            GlassIconPill(
                                icon = Icons.Rounded.ChatBubbleOutline,
                                label = if (syncState.unreadChat > 0) "Chat (${syncState.unreadChat})" else "Chat",
                                onClick = onToggleChat
                            )
                        }
                    }
                }
            }
        }
    }

    if (editingName) {
        RenameDialog(
            currentName = syncState.localName,
            onSave = {
                onRename(it)
                editingName = false
            },
            onDismiss = { editingName = false }
        )
    }
}

@Composable
private fun ExpandedPlayerOverlay(
    player: Media3PlayerController,
    playerState: PlayerUiState,
    sync: SyncController,
    syncState: SyncUiState,
    onBackToLobby: () -> Unit,
    onPickSubtitle: () -> Unit,
    onOpenRoom: () -> Unit
) {
    val context = LocalContext.current
    val audioManager = remember { context.getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    val activity = context as? Activity

    var hudVisible by remember { mutableStateOf(true) }
    var activeSheet by remember { mutableStateOf<String?>(null) } // "audio", "subs", "crop"
    var seekIndicator by remember { mutableStateOf<String?>(null) }
    var gestureHudLabel by remember { mutableStateOf<String?>(null) }
    var gestureHudValue by remember { mutableStateOf(0f) }

    LaunchedEffect(hudVisible, playerState.isPlaying, activeSheet) {
        if (hudVisible && playerState.isPlaying && activeSheet == null) {
            delay(2800)
            hudVisible = false
        }
    }

    LaunchedEffect(seekIndicator) {
        if (seekIndicator != null) {
            delay(750)
            seekIndicator = null
        }
    }

    LaunchedEffect(gestureHudLabel) {
        if (gestureHudLabel != null) {
            delay(1000)
            gestureHudLabel = null
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(playerState.duration) {
                detectTapGestures(
                    onTap = { hudVisible = !hudVisible },
                    onDoubleTap = { offset ->
                        if (offset.x < size.width / 2f) {
                            sync.syncSeekBy(-10.0)
                            seekIndicator = "-10s"
                        } else {
                            sync.syncSeekBy(10.0)
                            seekIndicator = "+10s"
                        }
                    }
                )
            }
            .pointerInput(Unit) {
                var accum = 0f
                var isLeft = true
                detectVerticalDragGestures(
                    onDragStart = { startOffset ->
                        isLeft = startOffset.x < size.width / 2f
                        accum = 0f
                    },
                    onVerticalDrag = { _, dragAmount ->
                        accum -= dragAmount
                        val stepThreshold = 28f
                        if (kotlin.math.abs(accum) >= stepThreshold) {
                            val steps = (accum / stepThreshold).toInt()
                            accum -= steps * stepThreshold
                            if (isLeft) {
                                val win = activity?.window
                                if (win != null) {
                                    val lp = win.attributes
                                    val cur = if (lp.screenBrightness < 0f) 0.5f else lp.screenBrightness
                                    val next = (cur + steps * 0.05f).coerceIn(0.05f, 1.0f)
                                    lp.screenBrightness = next
                                    win.attributes = lp
                                    gestureHudLabel = "Brightness"
                                    gestureHudValue = next
                                }
                            } else {
                                val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                                val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                                val nextVol = (curVol + steps).coerceIn(0, maxVol)
                                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0)
                                gestureHudLabel = "Volume"
                                gestureHudValue = nextVol.toFloat() / maxVol.toFloat()
                            }
                        }
                    }
                )
            }
    ) {
        // Double-tap seek pill
        AnimatedVisibility(
            visible = seekIndicator != null,
            enter = fadeIn(tween(120)) + scaleIn(initialScale = 0.88f),
            exit = fadeOut(tween(180)),
            modifier = Modifier.align(Alignment.Center)
        ) {
            LiquidGlassBox(shape = RoundedCornerShape(50), fill = LiquidGlassFillStrong) {
                Text(
                    text = seekIndicator.orEmpty(),
                    color = Color.White,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp)
                )
            }
        }

        // Left / Right vertical drag Brightness / Volume indicator pill
        AnimatedVisibility(
            visible = gestureHudLabel != null,
            enter = fadeIn(tween(120)),
            exit = fadeOut(tween(200)),
            modifier = Modifier
                .align(if (gestureHudLabel == "Brightness") Alignment.CenterStart else Alignment.CenterEnd)
                .padding(horizontal = 28.dp)
        ) {
            LiquidGlassBox(shape = RoundedCornerShape(24.dp), fill = LiquidGlassFillStrong) {
                Column(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Icon(
                        imageVector = if (gestureHudLabel == "Brightness") Icons.Rounded.BrightnessHigh else Icons.Rounded.VolumeUp,
                        contentDescription = null,
                        tint = CinemaRed,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.height(10.dp))
                    Box(
                        modifier = Modifier
                            .width(6.dp)
                            .height(108.dp)
                            .clip(RoundedCornerShape(50))
                            .background(Color.White.copy(alpha = 0.16f)),
                        contentAlignment = Alignment.BottomCenter
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .fillMaxHeight(gestureHudValue.coerceIn(0.03f, 1f))
                                .clip(RoundedCornerShape(50))
                                .background(CinemaRed)
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "${(gestureHudValue * 100).roundToInt()}%",
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        }

        // Floating Liquid-Glass Top & Bottom HUD
        AnimatedVisibility(
            visible = hudVisible,
            enter = fadeIn(tween(180)),
            exit = fadeOut(tween(220)),
            modifier = Modifier.fillMaxSize()
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 20.dp, vertical = 14.dp)
            ) {
                // Top Bar
                LiquidGlassBox(
                    shape = RoundedCornerShape(50),
                    modifier = Modifier.align(Alignment.TopCenter)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(9.dp)
                                    .clip(CircleShape)
                                    .background(CinemaRed)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = truncateTitle(playerState.filename, 22),
                                color = Color.White,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .background(Color.White.copy(alpha = 0.10f))
                                    .clickable(onClick = onOpenRoom)
                                    .padding(horizontal = 10.dp, vertical = 5.dp)
                            ) {
                                Text(
                                    text = if (syncState.peerConnected) "Synced • ${syncState.rttMs}ms" else "Watch Together",
                                    color = if (syncState.peerConnected) Color(0xFF4ADE80) else Color.White.copy(alpha = 0.85f),
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }

                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .background(CinemaRed.copy(alpha = 0.22f))
                                    .border(1.dp, CinemaRed.copy(alpha = 0.55f), RoundedCornerShape(50))
                                    .clickable(onClick = onBackToLobby)
                                    .padding(horizontal = 12.dp, vertical = 5.dp)
                            ) {
                                Text(
                                    text = "Lobby",
                                    color = Color.White,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }

                // Bottom Bar
                LiquidGlassBox(
                    shape = RoundedCornerShape(24.dp),
                    modifier = Modifier.align(Alignment.BottomCenter)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 10.dp)
                    ) {
                        var scrubbing by remember { mutableStateOf(false) }
                        var scrubPos by remember { mutableStateOf(0f) }
                        val duration = playerState.duration.coerceAtLeast(1.0)
                        val sliderVal = if (scrubbing) scrubPos else (playerState.currentTime / duration).toFloat().coerceIn(0f, 1f)

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = formatTime(if (scrubbing) scrubPos * duration else playerState.currentTime),
                                color = Color.White.copy(alpha = 0.85f),
                                fontSize = 11.sp
                            )
                            Slider(
                                value = sliderVal,
                                onValueChange = {
                                    scrubbing = true
                                    scrubPos = it
                                },
                                onValueChangeFinished = {
                                    sync.syncSeekTo(scrubPos * duration)
                                    scrubbing = false
                                },
                                colors = SliderDefaults.colors(
                                    thumbColor = CinemaRed,
                                    activeTrackColor = CinemaRed,
                                    inactiveTrackColor = Color.White.copy(alpha = 0.22f)
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(horizontal = 8.dp)
                                    .height(26.dp)
                            )
                            Text(
                                text = formatTime(playerState.duration),
                                color = Color.White.copy(alpha = 0.7f),
                                fontSize = 11.sp
                            )
                        }

                        Spacer(Modifier.height(4.dp))

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                IconButton(
                                    onClick = { sync.syncSeekBy(-10.0) },
                                    modifier = Modifier.size(36.dp)
                                ) {
                                    Icon(Icons.Rounded.Replay10, "Back 10s", tint = Color.White)
                                }
                                IconButton(
                                    onClick = { sync.syncTogglePlay() },
                                    modifier = Modifier
                                        .size(42.dp)
                                        .clip(CircleShape)
                                        .background(CinemaRed)
                                ) {
                                    Icon(
                                        imageVector = if (playerState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                        contentDescription = "Play/Pause",
                                        tint = Color.White
                                    )
                                }
                                IconButton(
                                    onClick = { sync.syncSeekBy(10.0) },
                                    modifier = Modifier.size(36.dp)
                                ) {
                                    Icon(Icons.Rounded.Forward10, "Forward 10s", tint = Color.White)
                                }
                            }

                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                PlayerSymbolButton(
                                    icon = Icons.Rounded.Audiotrack,
                                    contentDescription = "Audio",
                                    active = activeSheet == "audio",
                                    onClick = { activeSheet = if (activeSheet == "audio") null else "audio" }
                                )
                                PlayerSymbolButton(
                                    icon = Icons.Rounded.Subtitles,
                                    contentDescription = "Subtitles",
                                    active = activeSheet == "subs",
                                    onClick = { activeSheet = if (activeSheet == "subs") null else "subs" }
                                )
                                PlayerSymbolButton(
                                    icon = Icons.Rounded.AspectRatio,
                                    contentDescription = "Crop",
                                    active = activeSheet == "crop",
                                    onClick = { activeSheet = if (activeSheet == "crop") null else "crop" }
                                )
                                if (syncState.peerConnected) {
                                    Box {
                                        PlayerSymbolButton(
                                            icon = Icons.Rounded.ChatBubbleOutline,
                                            contentDescription = "Chat",
                                            active = syncState.unreadChat > 0,
                                            onClick = { sync.toggleChat() }
                                        )
                                        if (syncState.unreadChat > 0) {
                                            Box(
                                                modifier = Modifier
                                                    .align(Alignment.TopEnd)
                                                    .size(15.dp)
                                                    .clip(CircleShape)
                                                    .background(CinemaRed),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(
                                                    text = "${syncState.unreadChat}",
                                                    color = Color.White,
                                                    fontSize = 9.sp,
                                                    fontWeight = FontWeight.Bold
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Settings Popover Sheets (Audio / Subtitles / Crop)
        AnimatedVisibility(
            visible = activeSheet != null,
            enter = fadeIn(tween(160)) + scaleIn(initialScale = 0.94f),
            exit = fadeOut(tween(140)),
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 24.dp, bottom = 112.dp)
        ) {
            LiquidGlassBox(
                shape = RoundedCornerShape(22.dp),
                fill = LiquidGlassFillStrong,
                modifier = Modifier.width(300.dp)
            ) {
                Column(Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = when (activeSheet) {
                                "audio" -> "Audio Tracks"
                                "subs" -> "Subtitles & Style"
                                else -> "Screen Crop"
                            },
                            color = Color.White,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "Close",
                            tint = Color.White.copy(alpha = 0.7f),
                            modifier = Modifier
                                .size(20.dp)
                                .clickable { activeSheet = null }
                        )
                    }
                    Spacer(Modifier.height(10.dp))

                    when (activeSheet) {
                        "audio" -> {
                            if (playerState.audioTracks.isEmpty()) {
                                Text("No alternate audio tracks", color = Color.White.copy(0.6f), fontSize = 12.sp)
                            } else {
                                playerState.audioTracks.forEach { track ->
                                    SheetOptionRow(
                                        label = "${track.title} (${track.lang})",
                                        selected = track.selected,
                                        onClick = {
                                            player.selectAudio(track)
                                            activeSheet = null
                                        }
                                    )
                                }
                            }
                        }

                        "subs" -> {
                            SheetOptionRow(
                                label = "Off",
                                selected = playerState.subtitleTracks.none { it.selected },
                                onClick = { player.selectSubtitle(null) }
                            )
                            playerState.subtitleTracks.forEach { track ->
                                SheetOptionRow(
                                    label = "${track.title} (${track.lang})",
                                    selected = track.selected,
                                    onClick = { player.selectSubtitle(track) }
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = "+ Load External .srt / .vtt / .ass",
                                color = CinemaRed,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable {
                                        activeSheet = null
                                        onPickSubtitle()
                                    }
                                    .padding(vertical = 6.dp)
                            )
                            Spacer(Modifier.height(10.dp))
                            Text("Style", color = Color.White.copy(0.7f), fontSize = 11.sp)
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                SubtitleStyle.entries.forEach { st ->
                                    val active = playerState.subtitleStyle == st
                                    Text(
                                        text = st.name.lowercase().replaceFirstChar { it.uppercase() },
                                        color = Color.White,
                                        fontSize = 11.sp,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(if (active) CinemaRed else Color.White.copy(0.12f))
                                            .clickable { player.setSubtitleStyle(st) }
                                            .padding(horizontal = 10.dp, vertical = 5.dp)
                                    )
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Position", color = Color.White.copy(0.7f), fontSize = 11.sp)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(
                                        text = "Down",
                                        color = Color.White,
                                        fontSize = 11.sp,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(Color.White.copy(0.12f))
                                            .clickable { player.stepSubtitlePosition(-0.03f) }
                                            .padding(horizontal = 10.dp, vertical = 4.dp)
                                    )
                                    Text(
                                        text = "Up",
                                        color = Color.White,
                                        fontSize = 11.sp,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(Color.White.copy(0.12f))
                                            .clickable { player.stepSubtitlePosition(0.03f) }
                                            .padding(horizontal = 10.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }

                        "crop" -> {
                            listOf(
                                CropMode.FIT to "Fit (Original)",
                                CropMode.FILL to "Fill Screen (Crop)",
                                CropMode.CINEMA to "21:9 Bar Crop"
                            ).forEach { (mode, label) ->
                                SheetOptionRow(
                                    label = label,
                                    selected = playerState.cropMode == mode,
                                    onClick = {
                                        player.setCropMode(mode)
                                        activeSheet = null
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GlassIconPill(
    icon: ImageVector,
    label: String,
    accent: Boolean = false,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(if (accent) CinemaRed.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.10f))
            .border(
                1.dp,
                if (accent) CinemaRed.copy(alpha = 0.6f) else Color.White.copy(alpha = 0.16f),
                RoundedCornerShape(50)
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, contentDescription = label, tint = Color.White, modifier = Modifier.size(15.dp))
        Spacer(Modifier.width(5.dp))
        Text(label, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun SheetOptionRow(
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) CinemaRed.copy(alpha = 0.22f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            color = Color.White,
            fontSize = 12.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        if (selected) {
            Icon(Icons.Rounded.Check, null, tint = CinemaRed, modifier = Modifier.size(16.dp))
        }
    }
}

private fun formatTimeAgo(createdAtMs: Long): String {
    val diffSecs = ((System.currentTimeMillis() - createdAtMs) / 1000L).coerceAtLeast(0L)
    return when {
        diffSecs < 15 -> "Just now"
        diffSecs < 60 -> "${diffSecs}s ago"
        diffSecs < 3600 -> "${diffSecs / 60}m ago"
        else -> "${diffSecs / 3600}h ago"
    }
}

@Composable
private fun PlayerSymbolButton(
    icon: ImageVector,
    contentDescription: String,
    active: Boolean,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
            .background(if (active) CinemaRed.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.08f))
            .border(
                width = 1.dp,
                color = if (active) CinemaRed.copy(alpha = 0.65f) else Color.White.copy(alpha = 0.14f),
                shape = CircleShape
            )
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = if (active) CinemaRed else Color.White.copy(alpha = 0.9f),
            modifier = Modifier.size(18.dp)
        )
    }
}

@Composable
private fun ReadyStatusRow(
    label: String,
    statusText: String,
    isReady: Boolean
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Color.Black.copy(alpha = 0.35f))
            .padding(horizontal = 12.dp, vertical = 7.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            color = Color.White.copy(alpha = 0.9f),
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Spacer(Modifier.width(8.dp))
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(50))
                .background(
                    if (isReady) Color(0x3322C55E) else Color(0x2BF59E0B)
                )
                .padding(horizontal = 9.dp, vertical = 3.dp)
        ) {
            Text(
                text = statusText,
                color = if (isReady) Color(0xFF4ADE80) else Color(0xFFFBBF24),
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

@Composable
private fun ResumeRoomDialog(
    session: LastSession,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.65f))
            .clickable(onClick = onDismiss),
        contentAlignment = Alignment.Center
    ) {
        LiquidGlassBox(
            shape = RoundedCornerShape(26.dp),
            fill = LiquidGlassFillStrong,
            modifier = Modifier
                .fillMaxWidth(0.9f)
                .widthIn(max = 400.dp)
                .clickable(enabled = false) {}
        ) {
            Column(Modifier.padding(20.dp)) {
                Text(
                    text = "Do you want to start the same room?",
                    color = Color.White,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(10.dp))
                val roleLabel = if (session.role == "host") "Host" else "Join"
                val filePart = session.fileName?.let { " with \"$it\"" }.orEmpty()
                Text(
                    text = "Resume ${session.roomName} ($roleLabel)$filePart?",
                    color = Color.White.copy(alpha = 0.78f),
                    fontSize = 13.sp
                )
                Spacer(Modifier.height(18.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("No", color = Color.White.copy(alpha = 0.85f))
                    }
                    Button(
                        onClick = onConfirm,
                        colors = ButtonDefaults.buttonColors(containerColor = CinemaRed),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Start Same Room")
                    }
                }
            }
        }
    }
}

@Composable
private fun WatchTogetherModal(
    syncState: SyncUiState,
    initialTab: Int,
    onListRooms: suspend () -> List<RoomListing>,
    onHost: (String) -> Unit,
    onJoin: (String, String, String?, String?) -> Unit,
    onLeave: () -> Unit,
    onPickMovie: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var tab by remember(initialTab) { mutableStateOf(initialTab) }
    var hostPin by remember { mutableStateOf("") }
    var joinPin by remember { mutableStateOf("") }
    var rooms by remember { mutableStateOf<List<RoomListing>>(emptyList()) }
    var loadingRooms by remember { mutableStateOf(false) }
    var selectedRoom by remember { mutableStateOf<RoomListing?>(null) }

    val refreshRooms: () -> Unit = {
        scope.launch {
            loadingRooms = true
            rooms = onListRooms()
            selectedRoom = selectedRoom?.let { sel -> rooms.firstOrNull { it.roomId == sel.roomId } }
            loadingRooms = false
        }
    }

    LaunchedEffect(tab, syncState.status) {
        if (tab == 1 && syncState.status == RoomStatus.IDLE) {
            refreshRooms()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.65f))
            .clickable(onClick = onDismiss),
        contentAlignment = Alignment.Center
    ) {
        LiquidGlassBox(
            shape = RoundedCornerShape(26.dp),
            fill = LiquidGlassFillStrong,
            modifier = Modifier
                .fillMaxWidth(0.9f)
                .widthIn(max = 420.dp)
                .clickable(enabled = false) {}
        ) {
            Column(Modifier.padding(20.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val title = when {
                        syncState.status != RoomStatus.IDLE -> syncState.roomName ?: "Watch Together"
                        tab == 0 -> "Create Room"
                        else -> "Join Room"
                    }
                    Text(title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                    Icon(
                        Icons.Rounded.Close,
                        contentDescription = "Close",
                        tint = Color.White.copy(0.7f),
                        modifier = Modifier.clickable(onClick = onDismiss)
                    )
                }

                Spacer(Modifier.height(14.dp))

                if (syncState.peerConnected) {
                    Text(
                        text = "Connected with ${syncState.peerName ?: "Friend"} • ${syncState.rttMs}ms",
                        color = Color(0xFF4ADE80),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(8.dp))
                    val matchText = when (syncState.fileMatched) {
                        true -> "Movie verified & ready"
                        false -> syncState.fileMessage ?: "Movie file mismatch"
                        null -> "Waiting for movie verification..."
                    }
                    Text(
                        text = matchText,
                        color = if (syncState.fileMatched == false) CinemaRed else Color.White.copy(0.8f),
                        fontSize = 12.sp
                    )
                    if (syncState.fileMatched == false) {
                        Spacer(Modifier.height(10.dp))
                        Button(
                            onClick = onPickMovie,
                            colors = ButtonDefaults.buttonColors(containerColor = CinemaRed)
                        ) {
                            Text("Choose Matching File")
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                    OutlinedButton(
                        onClick = onLeave,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Leave Room", color = CinemaRed)
                    }
                } else if (syncState.status == RoomStatus.HOSTING) {
                    Text(
                        text = "${syncState.roomName ?: "${syncState.localName}'s room"} is live",
                        color = Color(0xFF4ADE80),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (!syncState.roomPassword.isNullOrBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "Password: ${syncState.roomPassword}",
                            color = Color.White,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Waiting for your friend to join...",
                        color = Color.White.copy(0.7f),
                        fontSize = 12.sp
                    )
                    Spacer(Modifier.height(16.dp))
                    OutlinedButton(
                        onClick = onLeave,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Leave Room", color = CinemaRed)
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Create", "Join").forEachIndexed { idx, title ->
                            val selected = tab == idx
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(50))
                                    .background(if (selected) CinemaRed else Color.White.copy(0.10f))
                                    .clickable { tab = idx }
                                    .padding(vertical = 9.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))

                    if (tab == 0) {
                        Text(
                            text = "Creating ${syncState.localName}'s room. Set a 4-digit password.",
                            color = Color.White.copy(0.78f),
                            fontSize = 12.5.sp
                        )
                        Spacer(Modifier.height(10.dp))
                        OutlinedTextField(
                            value = hostPin,
                            onValueChange = { hostPin = it.filter(Char::isDigit).take(4) },
                            placeholder = { Text("4-digit password", color = Color.White.copy(0.45f)) },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedTextColor = Color.White,
                                unfocusedTextColor = Color.White,
                                focusedBorderColor = CinemaRed,
                                unfocusedBorderColor = Color.White.copy(0.24f)
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(12.dp))
                        Button(
                            onClick = { onHost(hostPin) },
                            enabled = hostPin.length == 4,
                            colors = ButtonDefaults.buttonColors(containerColor = CinemaRed),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Create")
                        }
                    } else {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "ACTIVE ROOMS",
                                color = Color.White.copy(0.6f),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = if (loadingRooms) "Scanning..." else "Refresh",
                                color = CinemaRed,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable(enabled = !loadingRooms, onClick = refreshRooms)
                            )
                        }
                        Spacer(Modifier.height(8.dp))

                        if (loadingRooms && rooms.isEmpty()) {
                            Text(
                                text = "Looking for active rooms...",
                                color = Color.White.copy(0.55f),
                                fontSize = 12.5.sp,
                                modifier = Modifier.padding(vertical = 14.dp)
                            )
                        } else if (rooms.isEmpty()) {
                            Text(
                                text = "No active rooms right now. Ask your friend to create one!",
                                color = Color.White.copy(0.55f),
                                fontSize = 12.5.sp,
                                modifier = Modifier.padding(vertical = 14.dp)
                            )
                        } else {
                            LazyColumn(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(max = 180.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                items(rooms, key = { it.roomId }) { room ->
                                    val isSelected = selectedRoom?.roomId == room.roomId
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(
                                                if (isSelected) CinemaRed.copy(alpha = 0.22f)
                                                else Color.White.copy(alpha = 0.06f)
                                            )
                                            .border(
                                                width = 1.dp,
                                                color = if (isSelected) CinemaRed else Color.White.copy(alpha = 0.1f),
                                                shape = RoundedCornerShape(12.dp)
                                            )
                                            .clickable {
                                                selectedRoom = room
                                                joinPin = ""
                                            }
                                            .padding(horizontal = 12.dp, vertical = 10.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Box(
                                                modifier = Modifier
                                                    .size(8.dp)
                                                    .clip(CircleShape)
                                                    .background(Color(0xFF4ADE80))
                                            )
                                            Spacer(Modifier.width(8.dp))
                                            Text(
                                                text = room.roomName,
                                                color = Color.White,
                                                fontSize = 13.5.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                        Text(
                                            text = formatTimeAgo(room.createdAtMs),
                                            color = Color.White.copy(0.5f),
                                            fontSize = 11.sp
                                        )
                                    }
                                }
                            }
                        }

                        selectedRoom?.let { target ->
                            Spacer(Modifier.height(12.dp))
                            Text(
                                text = "Password for ${target.roomName}",
                                color = Color.White.copy(0.78f),
                                fontSize = 12.sp
                            )
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(
                                value = joinPin,
                                onValueChange = { joinPin = it.filter(Char::isDigit).take(4) },
                                placeholder = { Text("4-digit password", color = Color.White.copy(0.45f)) },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedTextColor = Color.White,
                                    unfocusedTextColor = Color.White,
                                    focusedBorderColor = CinemaRed,
                                    unfocusedBorderColor = Color.White.copy(0.24f)
                                ),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(Modifier.height(10.dp))
                            Button(
                                onClick = {
                                    onJoin(target.ticket, joinPin, target.roomName, target.hostName)
                                },
                                enabled = joinPin.length == 4 && syncState.status != RoomStatus.CONNECTING,
                                colors = ButtonDefaults.buttonColors(containerColor = CinemaRed),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(if (syncState.status == RoomStatus.CONNECTING) "Connecting..." else "Join")
                            }
                        }
                    }

                    if (!syncState.error.isNullOrBlank()) {
                        Spacer(Modifier.height(10.dp))
                        Text(syncState.error.orEmpty(), color = CinemaRed, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun TypingBubblePill(
    peerName: String,
    onClick: (() -> Unit)? = null
) {
    val transition = rememberInfiniteTransition(label = "typingDots")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 3f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1050, easing = LinearEasing)
        ),
        label = "dotPhase"
    )

    LiquidGlassBox(
        shape = RoundedCornerShape(50),
        fill = Color(0xBD24131D),
        modifier = if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF4ADE80))
            )
            Text(
                text = androidx.compose.ui.text.buildAnnotatedString {
                    pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold))
                    append(peerName)
                    pop()
                    append(" is typing")
                },
                color = Color.White,
                fontSize = 11.5.sp
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                for (i in 0..2) {
                    val dist = kotlin.math.abs(phase - (i + 0.5f))
                    val active = (1f - (dist / 0.9f)).coerceIn(0f, 1f)
                    Box(
                        modifier = Modifier
                            .offset(y = (-2.5f * active).dp)
                            .size(4.5.dp)
                            .clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.45f + 0.55f * active))
                    )
                }
            }
        }
    }
}

@Composable
private fun EphemeralChatSheet(
    syncState: SyncUiState,
    onSend: (String) -> Unit,
    onTyping: (Boolean) -> Unit,
    onClose: () -> Unit
) {
    var draft by remember { mutableStateOf("") }
    var lastTypingSentAt by remember { mutableStateOf(0L) }
    val scope = rememberCoroutineScope()
    var stopTypingJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }

    LiquidGlassBox(
        shape = RoundedCornerShape(24.dp),
        fill = LiquidGlassFillStrong,
        modifier = Modifier
            .width(310.dp)
            .heightIn(min = 280.dp, max = 380.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Live Chat (Ephemeral)", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Close chat",
                    tint = Color.White.copy(0.7f),
                    modifier = Modifier
                        .size(18.dp)
                        .clickable(onClick = onClose)
                )
            }
            Spacer(Modifier.height(8.dp))

            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(syncState.chatMessages, key = { it.id }) { msg ->
                    Column(
                        horizontalAlignment = if (msg.isSelf) Alignment.End else Alignment.Start,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = msg.sender,
                            color = if (msg.isSelf) CinemaRed else Color.White.copy(0.6f),
                            fontSize = 10.sp
                        )
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(if (msg.isSelf) CinemaRed.copy(0.24f) else Color.White.copy(0.10f))
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            Text(msg.text, color = Color.White, fontSize = 12.sp)
                        }
                    }
                }
                if (syncState.peerTyping) {
                    item(key = "peer_typing_indicator") {
                        TypingBubblePill(peerName = syncState.peerName ?: "Friend")
                    }
                }
            }

            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                listOf("🍿", "😂", "😱", "❤️", "🔥").forEach { emoji ->
                    Text(
                        text = emoji,
                        fontSize = 18.sp,
                        modifier = Modifier
                            .clip(CircleShape)
                            .clickable { onSend(emoji) }
                            .padding(4.dp)
                    )
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { next ->
                        draft = next
                        stopTypingJob?.cancel()
                        if (next.isBlank()) {
                            onTyping(false)
                        } else {
                            val now = System.currentTimeMillis()
                            if (now - lastTypingSentAt > 1200L) {
                                lastTypingSentAt = now
                                onTyping(true)
                            }
                            stopTypingJob = scope.launch {
                                delay(2000)
                                onTyping(false)
                            }
                        }
                    },
                    placeholder = { Text("Message...", color = Color.White.copy(0.45f), fontSize = 12.sp) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedBorderColor = CinemaRed,
                        unfocusedBorderColor = Color.White.copy(0.2f)
                    ),
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(6.dp))
                IconButton(
                    onClick = {
                        if (draft.isNotBlank()) {
                            stopTypingJob?.cancel()
                            lastTypingSentAt = 0L
                            onSend(draft)
                            draft = ""
                        }
                    },
                    modifier = Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(CinemaRed)
                ) {
                    Icon(Icons.AutoMirrored.Rounded.Send, "Send", tint = Color.White, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun RenameDialog(
    currentName: String,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var text by remember { mutableStateOf(currentName) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF140E14),
        titleContentColor = Color.White,
        textContentColor = Color.White,
        title = { Text("Display Name") },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it.take(20) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = CinemaRed
                )
            )
        },
        confirmButton = {
            TextButton(onClick = { onSave(text) }) {
                Text("Save", color = CinemaRed)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = Color.White.copy(0.7f))
            }
        }
    )
}

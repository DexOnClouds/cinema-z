package com.cinemaz.app.sync

import android.content.Context
import android.net.Uri
import com.cinemaz.app.core.*
import com.cinemaz.app.core.hostRoom as coreHostRoom
import com.cinemaz.app.core.joinRoom as coreJoinRoom
import com.cinemaz.app.player.Media3PlayerController
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs

enum class RoomStatus { IDLE, HOSTING, CONNECTING, CONNECTED, DISCONNECTED }

data class RoomListing(
    val roomId: String,
    val roomName: String,
    val hostName: String,
    val ticket: String,
    val createdAtMs: Long,
    val updatedAtMs: Long
)

data class LastSession(
    val role: String, // "host" | "guest"
    val password: String,
    val roomName: String,
    val hostName: String,
    val ticket: String?,
    val fileUri: String?,
    val fileName: String?,
    val savedAtMs: Long
)

data class ChatMessage(
    val id: String,
    val sender: String,
    val text: String,
    val isSelf: Boolean,
    val sentAtMs: Long
)

data class SyncUiState(
    val localName: String = "",
    val peerName: String? = null,
    val role: String = "none",
    val status: RoomStatus = RoomStatus.IDLE,
    val ticket: String? = null,
    val roomName: String? = null,
    val roomPassword: String? = null,
    val peerConnected: Boolean = false,
    val peerFileName: String? = null,
    val fileMatched: Boolean? = null,
    val fileMessage: String? = null,
    val rttMs: Long = 0,
    val notification: String? = null,
    val error: String? = null,
    val chatMessages: List<ChatMessage> = emptyList(),
    val unreadChat: Int = 0,
    val whispers: List<ChatMessage> = emptyList(),
    val peerTyping: Boolean = false,
    val chatOpen: Boolean = false,
    val pendingResume: LastSession? = null
)

class SyncController(
    private val context: Context,
    private val mpv: Media3PlayerController
) {
    private val prefs = context.getSharedPreferences("cinemaz_prefs", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _state = MutableStateFlow(
        SyncUiState(
            localName = loadOrCreateUsername(),
            pendingResume = loadLastSession()
        )
    )
    val state: StateFlow<SyncUiState> = _state.asStateFlow()

    private var currentUri: Uri? = null
    private var currentFileName: String? = null
    private var currentFingerprintJson: String? = null
    private var lastLocalActionAt = 0L
    private var toastJob: Job? = null
    private var whisperJob: Job? = null
    private var typingJob: Job? = null

    val isMismatchBlocked: Boolean
        get() = _state.value.peerConnected && _state.value.fileMatched == false

    init {
        startEventPump()
        startHeartbeatLoop()
    }

    private fun loadOrCreateUsername(): String {
        val saved = prefs.getString("username", null)
        if (!saved.isNullOrBlank()) return saved
        val adjs = listOf("Crimson", "Velvet", "Midnight", "Silver", "Neon", "Amber", "Cosmic", "Scarlet")
        val nouns = listOf("Fox", "Owl", "Lynx", "Hawk", "Wolf", "Panda", "Falcon", "Tiger")
        val name = "${adjs.random()}${nouns.random()}${(10..99).random()}"
        prefs.edit().putString("username", name).apply()
        return name
    }

    fun renameUser(next: String) {
        val cleaned = next.trim().take(20)
        if (cleaned.isEmpty()) return
        prefs.edit().putString("username", cleaned).apply()
        _state.update { it.copy(localName = cleaned) }
        if (_state.value.status != RoomStatus.IDLE) {
            scope.launch(Dispatchers.IO) { updateDisplayName(cleaned) }
        }
    }

    private fun loadLastSession(): LastSession? {
        val raw = prefs.getString("last_session", null) ?: return null
        return runCatching {
            val obj = JSONObject(raw)
            val savedAt = obj.optLong("savedAtMs", 0L)
            if (System.currentTimeMillis() - savedAt > 24L * 60 * 60 * 1000) {
                prefs.edit().remove("last_session").apply()
                return null
            }
            val role = obj.optString("role")
            val password = obj.optString("password")
            if (role.isBlank() || password.length != 4) return null
            LastSession(
                role = role,
                password = password,
                roomName = obj.optString("roomName", "Friend's room"),
                hostName = obj.optString("hostName", "Friend"),
                ticket = obj.optString("ticket").takeIf { it.isNotBlank() },
                fileUri = obj.optString("fileUri").takeIf { it.isNotBlank() },
                fileName = obj.optString("fileName").takeIf { it.isNotBlank() },
                savedAtMs = savedAt
            )
        }.getOrNull()
    }

    private fun saveLastSession(session: LastSession) {
        val obj = JSONObject().apply {
            put("role", session.role)
            put("password", session.password)
            put("roomName", session.roomName)
            put("hostName", session.hostName)
            put("ticket", session.ticket ?: "")
            put("fileUri", session.fileUri ?: "")
            put("fileName", session.fileName ?: "")
            put("savedAtMs", session.savedAtMs)
        }
        prefs.edit().putString("last_session", obj.toString()).apply()
    }

    private fun clearLastSession() {
        prefs.edit().remove("last_session").apply()
    }

    fun onFileSelected(uri: Uri, name: String) {
        currentUri = uri
        currentFileName = name
        currentFingerprintJson = null
        loadLastSession()?.let { existing ->
            saveLastSession(
                existing.copy(
                    fileUri = uri.toString(),
                    fileName = name,
                    savedAtMs = System.currentTimeMillis()
                )
            )
        }
    }

    fun onDurationKnown(durationSecs: Double) {
        val uri = currentUri ?: return
        val name = currentFileName ?: return
        if (durationSecs <= 0.1 || currentFingerprintJson != null) return

        scope.launch(Dispatchers.IO) {
            runCatching {
                val pfd = context.contentResolver.openFileDescriptor(uri, "r") ?: return@launch
                val fpJson = computeFingerprintFd(pfd.detachFd(), name, durationSecs)
                currentFingerprintJson = fpJson
                if (_state.value.status != RoomStatus.IDLE) {
                    updateLocalFileJson(fpJson)
                }
            }
        }
    }

    suspend fun listActiveRooms(): List<RoomListing> = withContext(Dispatchers.IO) {
        runCatching {
            val raw = listActiveRoomsJson()
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        RoomListing(
                            roomId = o.optString("roomId"),
                            roomName = o.optString("roomName"),
                            hostName = o.optString("hostName"),
                            ticket = o.optString("ticket"),
                            createdAtMs = o.optLong("createdAtMs", 0L),
                            updatedAtMs = o.optLong("updatedAtMs", 0L)
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    fun hostRoom(
        password: String,
        roomNameOverride: String? = null,
        onSuccess: () -> Unit = {}
    ) {
        val myName = _state.value.localName
        val roomName = roomNameOverride?.takeIf { it.isNotBlank() } ?: "$myName's room"
        val fp = currentFingerprintJson
        _state.update {
            SyncUiState(
                localName = myName,
                role = "host",
                status = RoomStatus.HOSTING,
                roomName = roomName,
                roomPassword = password
            )
        }
        scope.launch(Dispatchers.IO) {
            runCatching { coreHostRoom(myName, password, fp, roomNameOverride) }
                .onSuccess { ticket ->
                    saveLastSession(
                        LastSession(
                            role = "host",
                            password = password,
                            roomName = roomName,
                            hostName = myName,
                            ticket = ticket,
                            fileUri = currentUri?.toString(),
                            fileName = currentFileName,
                            savedAtMs = System.currentTimeMillis()
                        )
                    )
                    _state.update {
                        it.copy(
                            role = "host",
                            status = RoomStatus.HOSTING,
                            ticket = ticket,
                            roomName = roomName,
                            roomPassword = password,
                            error = null
                        )
                    }
                    currentFingerprintJson?.let { latestFp ->
                        runCatching { updateLocalFileJson(latestFp) }
                    }
                    withContext(Dispatchers.Main) { onSuccess() }
                }
                .onFailure { e ->
                    _state.update { it.copy(role = "none", status = RoomStatus.IDLE, error = e.message) }
                }
        }
    }

    fun joinRoom(
        ticket: String,
        password: String,
        roomName: String? = null,
        hostName: String? = null,
        isRejoin: Boolean = false,
        onSuccess: () -> Unit
    ) {
        val myName = _state.value.localName
        val fp = currentFingerprintJson
        _state.update {
            SyncUiState(
                localName = myName,
                role = "guest",
                status = RoomStatus.CONNECTING,
                ticket = ticket.trim(),
                roomName = roomName,
                roomPassword = password
            )
        }
        scope.launch(Dispatchers.IO) {
            runCatching { coreJoinRoom(ticket.trim(), password, myName, fp, isRejoin) }
                .onSuccess {
                    saveLastSession(
                        LastSession(
                            role = "guest",
                            password = password,
                            roomName = roomName ?: "${hostName ?: "Friend"}'s room",
                            hostName = hostName ?: "Friend",
                            ticket = ticket.trim(),
                            fileUri = currentUri?.toString(),
                            fileName = currentFileName,
                            savedAtMs = System.currentTimeMillis()
                        )
                    )
                    _state.update {
                        it.copy(
                            role = "guest",
                            status = RoomStatus.CONNECTED,
                            peerConnected = true,
                            error = null
                        )
                    }
                    currentFingerprintJson?.let { latestFp ->
                        runCatching { updateLocalFileJson(latestFp) }
                    }
                    withContext(Dispatchers.Main) { onSuccess() }
                }
                .onFailure { e ->
                    _state.update { it.copy(role = "none", status = RoomStatus.IDLE, error = e.message) }
                }
        }
    }

    fun leave() {
        clearLastSession()
        scope.launch(Dispatchers.IO) { leaveRoom() }
        mpv.setSpeed(1.0)
        _state.update { SyncUiState(localName = it.localName) }
    }

    fun dismissResume() {
        clearLastSession()
        _state.update { it.copy(pendingResume = null) }
    }

    fun resumeSession(onDone: () -> Unit) {
        val session = _state.value.pendingResume ?: return
        _state.update { it.copy(pendingResume = null) }

        if (!session.fileUri.isNullOrBlank()) {
            runCatching {
                val uri = Uri.parse(session.fileUri)
                val loadedName = mpv.loadUriPaused(uri)
                if (loadedName != null) {
                    onFileSelected(uri, loadedName)
                }
            }
        }

        scope.launch(Dispatchers.IO) {
            val myName = _state.value.localName
            val fp = currentFingerprintJson
            val rooms = listActiveRooms()
            val match = rooms.firstOrNull {
                it.roomName == session.roomName || it.hostName == session.hostName
            }

            if (session.role == "host" && match == null) {
                withContext(Dispatchers.Main) {
                    hostRoom(session.password, session.roomName, onDone)
                }
                return@launch
            }

            var ok = false
            var targetRoomName = session.roomName
            if (match != null) {
                targetRoomName = match.roomName
                ok = runCatching {
                    coreJoinRoom(match.ticket, session.password, myName, currentFingerprintJson ?: fp, true)
                }.isSuccess
            }
            if (!ok && !session.ticket.isNullOrBlank()) {
                ok = runCatching {
                    coreJoinRoom(session.ticket, session.password, myName, currentFingerprintJson ?: fp, true)
                }.isSuccess
            }

            if (ok) {
                currentFingerprintJson?.let { latestFp ->
                    runCatching { updateLocalFileJson(latestFp) }
                }
            }

            withContext(Dispatchers.Main) {
                if (ok) {
                    _state.update {
                        it.copy(
                            role = "guest",
                            status = RoomStatus.CONNECTED,
                            peerConnected = true,
                            roomName = targetRoomName,
                            roomPassword = session.password,
                            error = null
                        )
                    }
                }
                onDone()
            }
        }
    }

    fun syncTogglePlay() {
        if (isMismatchBlocked) {
            showNotice(_state.value.fileMessage ?: "File mismatch — select matching movie", null)
            return
        }
        lastLocalActionAt = System.currentTimeMillis()
        val nowPlaying = mpv.togglePlay()
        if (_state.value.peerConnected) {
            val pos = mpv.state.value.currentTime
            scope.launch(Dispatchers.IO) {
                sendControl(if (nowPlaying) "play" else "pause", pos)
            }
        }
    }

    fun syncSeekTo(seconds: Double) {
        if (isMismatchBlocked) return
        lastLocalActionAt = System.currentTimeMillis()
        val target = mpv.seekTo(seconds)
        if (_state.value.peerConnected) {
            scope.launch(Dispatchers.IO) { sendControl("seek", target) }
        }
    }

    fun syncSeekBy(delta: Double) {
        if (isMismatchBlocked) return
        lastLocalActionAt = System.currentTimeMillis()
        val target = mpv.seekBy(delta)
        if (_state.value.peerConnected) {
            scope.launch(Dispatchers.IO) { sendControl("seek", target) }
        }
    }

    fun sendChatMessage(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty() || !_state.value.peerConnected) return
        val msg = ChatMessage(
            id = "${System.currentTimeMillis()}-${(100..999).random()}",
            sender = _state.value.localName,
            text = trimmed,
            isSelf = true,
            sentAtMs = System.currentTimeMillis()
        )
        _state.update { it.copy(chatMessages = (it.chatMessages + msg).takeLast(100)) }
        scope.launch(Dispatchers.IO) {
            sendTyping(false)
            sendChat(trimmed)
        }
    }

    fun sendTypingStatus(isTyping: Boolean) {
        if (!_state.value.peerConnected) return
        scope.launch(Dispatchers.IO) { sendTyping(isTyping) }
    }

    fun toggleChat(force: Boolean? = null) {
        _state.update { cur ->
            val next = force ?: !cur.chatOpen
            cur.copy(
                chatOpen = next,
                unreadChat = if (next) 0 else cur.unreadChat,
                whispers = if (next) emptyList() else cur.whispers
            )
        }
    }

    fun clearNotice() {
        toastJob?.cancel()
        _state.update { it.copy(notification = null) }
    }

    private fun showNotice(msg: String, durationMs: Long? = 3200L) {
        _state.update { it.copy(notification = msg) }
        toastJob?.cancel()
        if (durationMs != null) {
            toastJob = scope.launch {
                delay(durationMs)
                _state.update { if (it.notification == msg) it.copy(notification = null) else it }
            }
        }
    }

    private fun startHeartbeatLoop() {
        scope.launch {
            while (isActive) {
                delay(1200)
                val ps = mpv.state.value
                if (_state.value.peerConnected && ps.isLoaded) {
                    withContext(Dispatchers.IO) {
                        sendHeartbeat(ps.currentTime, ps.isPlaying)
                    }
                }
            }
        }
    }

    private fun startEventPump() {
        scope.launch(Dispatchers.IO) {
            while (isActive) {
                val jsonStr = nextSyncEventJson(250u) ?: continue
                withContext(Dispatchers.Main) {
                    handleEventJson(jsonStr)
                }
            }
        }
    }

    private fun handleEventJson(raw: String) {
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val peerLabel = _state.value.peerName ?: "Friend"

        when (obj.optString("event")) {
            "roomCreated" -> _state.update {
                it.copy(
                    status = RoomStatus.HOSTING,
                    ticket = obj.optString("ticket"),
                    roomName = obj.optString("room_name").takeIf { n -> n.isNotBlank() } ?: it.roomName,
                    error = null
                )
            }
            "peerConnected" -> {
                val name = obj.optString("display_name", "Friend")
                val isRejoin = obj.optBoolean("is_rejoin", false)
                _state.update {
                    it.copy(status = RoomStatus.CONNECTED, peerConnected = true, peerName = name, error = null)
                }
                showNotice(if (isRejoin) "$name has rejoined" else "$name joined the theater!")
                currentFingerprintJson?.let { latestFp ->
                    scope.launch(Dispatchers.IO) {
                        runCatching { updateLocalFileJson(latestFp) }
                    }
                }
                val ps = mpv.state.value
                if (_state.value.role == "host" && ps.isLoaded) {
                    scope.launch(Dispatchers.IO) { sendHeartbeat(ps.currentTime, ps.isPlaying) }
                }
            }
            "peerRenamed" -> {
                val name = obj.optString("display_name", "Friend")
                _state.update { it.copy(peerName = name) }
            }
            "peerFileUpdated" -> {
                val fileObj = obj.optJSONObject("file")
                val peerFileName = fileObj?.optString("fileName")
                val isMatch = obj.optBoolean("is_match", true)
                val reason = if (obj.isNull("mismatch_reason")) null else obj.optString("mismatch_reason")
                val nameDiffers = obj.optBoolean("filename_differs", false)

                _state.update {
                    it.copy(peerFileName = peerFileName, fileMatched = isMatch, fileMessage = reason)
                }
                if (!isMatch) {
                    if (mpv.state.value.isPlaying) mpv.pause()
                    showNotice(reason ?: "File mismatch — choose the same movie", null)
                } else if (nameDiffers && reason != null) {
                    showNotice(reason, 1400L)
                } else {
                    clearNotice()
                }
            }
            "remoteControl" -> {
                if (isMismatchBlocked) return
                val action = obj.optString("action")
                val pos = obj.optDouble("position_secs", 0.0)
                val comp = obj.optDouble("compensated_secs", pos)
                when (action) {
                    "play" -> {
                        mpv.applyRemotePlay(comp)
                        showNotice("$peerLabel started playback")
                    }
                    "pause" -> {
                        mpv.applyRemotePause(pos)
                        showNotice("$peerLabel paused the movie")
                    }
                    "seek" -> {
                        mpv.seekTo(pos)
                        val m = (pos / 60).toInt()
                        val s = (pos % 60).toInt()
                        showNotice("$peerLabel jumped to $m:${s.toString().padStart(2, '0')}")
                    }
                }
            }
            "remoteHeartbeat" -> {
                val ps = mpv.state.value
                if (!ps.isLoaded) return
                if (isMismatchBlocked) {
                    if (ps.isPlaying) mpv.pause()
                    return
                }
                val pos = obj.optDouble("position_secs", 0.0)
                val peerPlaying = obj.optBoolean("is_playing", false)
                val rtt = obj.optLong("rtt_ms", 0L)
                val targetPos = if (peerPlaying) pos + rtt / 2000.0 else pos
                val drift = targetPos - ps.currentTime
                val absDrift = abs(drift)

                val recentlyActed = System.currentTimeMillis() - lastLocalActionAt < 900
                if (!recentlyActed && peerPlaying != ps.isPlaying) {
                    if (peerPlaying) mpv.applyRemotePlay(targetPos) else mpv.applyRemotePause(pos)
                }

                if (peerPlaying && ps.isPlaying) {
                    when {
                        absDrift > 1.5 -> {
                            mpv.seekTo(targetPos)
                            mpv.setSpeed(1.0)
                        }
                        absDrift >= 0.22 -> mpv.setSpeed(if (drift > 0) 1.06 else 0.94)
                        else -> mpv.setSpeed(1.0)
                    }
                } else {
                    mpv.setSpeed(1.0)
                }
                _state.update { it.copy(rttMs = rtt) }
            }
            "chatReceived" -> {
                val msg = ChatMessage(
                    id = "${System.currentTimeMillis()}-${(100..999).random()}",
                    sender = obj.optString("sender", peerLabel),
                    text = obj.optString("text", ""),
                    isSelf = false,
                    sentAtMs = obj.optLong("sent_at_ms", System.currentTimeMillis())
                )
                typingJob?.cancel()
                _state.update { cur ->
                    cur.copy(
                        chatMessages = (cur.chatMessages + msg).takeLast(100),
                        unreadChat = if (!cur.chatOpen) cur.unreadChat + 1 else 0,
                        whispers = if (!cur.chatOpen) (cur.whispers + msg).takeLast(3) else emptyList(),
                        peerTyping = false
                    )
                }
                if (!_state.value.chatOpen) {
                    whisperJob?.cancel()
                    whisperJob = scope.launch {
                        delay(6000)
                        _state.update { it.copy(whispers = emptyList()) }
                    }
                }
            }
            "peerTyping" -> {
                val isTyping = obj.optBoolean("is_typing", false)
                typingJob?.cancel()
                _state.update { it.copy(peerTyping = isTyping) }
                if (isTyping) {
                    typingJob = scope.launch {
                        delay(3500)
                        _state.update { it.copy(peerTyping = false) }
                    }
                }
            }
            "peerDisconnected" -> {
                typingJob?.cancel()
                mpv.setSpeed(1.0)
                if (mpv.state.value.isPlaying) mpv.pause()
                val cur = _state.value
                if (cur.role == "guest" && !cur.roomPassword.isNullOrBlank() && !cur.roomName.isNullOrBlank()) {
                    val savedPin = cur.roomPassword
                    val savedRoom = cur.roomName
                    _state.update {
                        it.copy(
                            role = "host",
                            status = RoomStatus.HOSTING,
                            peerConnected = false,
                            peerTyping = false,
                            peerFileName = null,
                            fileMatched = null,
                            fileMessage = null
                        )
                    }
                    showNotice("$peerLabel disconnected — waiting for them to rejoin", null)
                    hostRoom(savedPin, savedRoom)
                } else {
                    _state.update {
                        it.copy(
                            status = if (it.role == "host") RoomStatus.HOSTING else RoomStatus.DISCONNECTED,
                            peerConnected = false,
                            peerTyping = false,
                            peerFileName = null,
                            fileMatched = null,
                            fileMessage = null
                        )
                    }
                    showNotice("$peerLabel disconnected — waiting for them to rejoin", null)
                }
            }
            "error" -> {
                _state.update { it.copy(error = obj.optString("message")) }
            }
        }
    }

    fun destroy() {
        if (_state.value.status != RoomStatus.IDLE) {
            runCatching { leaveRoom() }
        }
        scope.cancel()
    }
}
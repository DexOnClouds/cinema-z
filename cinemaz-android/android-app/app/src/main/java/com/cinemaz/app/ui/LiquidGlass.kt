package com.cinemaz.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemaz.app.R
import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random

@OptIn(ExperimentalTextApi::class)
private fun varFont(resId: Int, weight: Int, italic: Boolean = false) = Font(
    resId = resId,
    weight = FontWeight(weight),
    style = if (italic) FontStyle.Italic else FontStyle.Normal,
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

val CinemaSans = FontFamily(
    varFont(R.font.montserrat, 400),
    varFont(R.font.montserrat, 500),
    varFont(R.font.montserrat, 600),
    varFont(R.font.montserrat, 700),
)

val CinemaSerif = FontFamily(
    varFont(R.font.eb_garamond, 400),
    varFont(R.font.eb_garamond, 500),
    varFont(R.font.eb_garamond, 600),
    varFont(R.font.eb_garamond_italic, 400, italic = true),
)

val CinemaMono = FontFamily(
    varFont(R.font.jetbrains_mono, 400),
    varFont(R.font.jetbrains_mono, 700),
)

val CinemaTypography = Typography(
    displayLarge = TextStyle(fontFamily = CinemaSerif, fontWeight = FontWeight.W500, fontSize = 34.sp),
    headlineMedium = TextStyle(fontFamily = CinemaSerif, fontWeight = FontWeight.W500, fontSize = 24.sp),
    titleLarge = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W600, fontSize = 18.sp),
    titleMedium = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W600, fontSize = 15.sp),
    bodyLarge = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W400, fontSize = 14.sp),
    bodyMedium = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W400, fontSize = 13.sp),
    labelLarge = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W600, fontSize = 13.sp, letterSpacing = 0.3.sp),
    labelSmall = TextStyle(fontFamily = CinemaSans, fontWeight = FontWeight.W500, fontSize = 11.sp, letterSpacing = 0.5.sp),
)

val CinemaRed = Color(0xFFEF4444)
val CinemaDark = Color(0xFF050406)
val LiquidGlassFill = Color(0x8E141016)
val LiquidGlassFillStrong = Color(0xD8120F15)

val LiquidGlassBorderBrush = Brush.linearGradient(
    colors = listOf(
        Color.White.copy(alpha = 0.36f),
        Color.White.copy(alpha = 0.06f),
        Color.White.copy(alpha = 0.16f),
    )
)

@Composable
fun LiquidGlassBox(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(22.dp),
    fill: Color = LiquidGlassFill,
    borderWidth: Dp = 1.dp,
    contentAlignment: Alignment = Alignment.Center,
    content: @Composable BoxScope.() -> Unit
) {
    Box(
        modifier = modifier
            .clip(shape)
            .background(fill)
            .drawBehind {
                // Subtle top-to-bottom liquid glass specular sheen
                drawRect(
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            Color.White.copy(alpha = 0.10f),
                            Color.White.copy(alpha = 0.02f),
                            Color.Transparent
                        )
                    )
                )
            }
            .border(borderWidth, LiquidGlassBorderBrush, shape),
        contentAlignment = contentAlignment,
        content = content
    )
}

@Composable
fun StarfieldBackdrop(modifier: Modifier = Modifier) {
    val stars = remember {
        val rng = Random(42)
        List(46) {
            Triple(
                rng.nextFloat(),
                rng.nextFloat(),
                rng.nextFloat() * 1.6f + 0.6f
            )
        }
    }
    val transition = rememberInfiniteTransition(label = "stars")
    val drift by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 18000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "drift"
    )

    Canvas(modifier = modifier.fillMaxSize()) {
        drawRect(CinemaDark)
        // Subtle radial crimson spotlight
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(
                    CinemaRed.copy(alpha = 0.14f),
                    CinemaRed.copy(alpha = 0.03f),
                    Color.Transparent
                ),
                center = Offset(size.width * 0.5f, size.height * 0.42f),
                radius = size.maxDimension * 0.52f
            ),
            radius = size.maxDimension * 0.52f,
            center = Offset(size.width * 0.5f, size.height * 0.42f)
        )

        stars.forEachIndexed { idx, (xFrac, yFrac, r) ->
            val y = ((yFrac + drift * (0.15f + (idx % 4) * 0.05f)) % 1f) * size.height
            val twinkle = 0.25f + 0.55f * ((sin((drift * 2f * PI + idx).toDouble()).toFloat() + 1f) * 0.5f)
            drawCircle(
                color = Color.White.copy(alpha = twinkle * 0.6f),
                radius = r.dp.toPx() * 0.6f,
                center = Offset(xFrac * size.width, y)
            )
        }
    }
}

@Composable
fun LiquidGlassFolderButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .size(width = 168.dp, height = 136.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        // Back folder tab layer
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(start = 12.dp, top = 4.dp)
                .size(width = 66.dp, height = 28.dp)
                .clip(RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp))
                .background(CinemaRed.copy(alpha = 0.34f))
                .border(1.dp, LiquidGlassBorderBrush, RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp))
        )

        // Back card layer
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 8.dp)
                .size(width = 152.dp, height = 110.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(Color(0xFF1D1014))
                .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(22.dp))
        )

        // Front frosted liquid-glass body
        LiquidGlassBox(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .size(width = 156.dp, height = 104.dp)
                .shadow(20.dp, RoundedCornerShape(22.dp), ambientColor = CinemaRed.copy(alpha = 0.25f)),
            shape = RoundedCornerShape(22.dp),
            fill = Color(0xB3161015)
        ) {
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(CircleShape)
                    .background(
                        Brush.linearGradient(
                            listOf(
                                CinemaRed.copy(alpha = 0.92f),
                                Color(0xFFB91C1C).copy(alpha = 0.88f)
                            )
                        )
                    )
                    .border(1.dp, Color.White.copy(alpha = 0.35f), CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.PlayArrow,
                    contentDescription = "Select movie",
                    tint = Color.White,
                    modifier = Modifier.size(32.dp)
                )
            }
        }
    }
}

@Composable
fun VelvetCinemaChair(
    seatLabel: String,
    occupantName: String?,
    isSelf: Boolean,
    dimmed: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val alpha = if (dimmed) 0.28f else 1f
    val velvetTop = Color(0xFFB91C1C).copy(alpha = alpha)
    val velvetMid = Color(0xFF88131D).copy(alpha = alpha)
    val velvetBottom = Color(0xFF4C0910).copy(alpha = alpha)
    val velvetEdge = Color(0xFFF87171).copy(alpha = 0.42f * alpha)
    val armBase = Color(0xFF4F0D15).copy(alpha = alpha)
    val armPad = Color(0xFF9F1B24).copy(alpha = alpha)
    val legColor = Color(0xFF18141C).copy(alpha = alpha)
    val silhouette = Color(0xFF1A1720).copy(alpha = alpha)
    val silhouetteHi = Color(0xFF292330).copy(alpha = alpha)

    Column(
        modifier = modifier
            .width(126.dp)
            .clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = Modifier.size(width = 104.dp, height = 98.dp),
            contentAlignment = Alignment.BottomCenter
        ) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val w = size.width
                val h = size.height

                // Floor shadow
                drawOval(
                    color = Color.Black.copy(alpha = 0.72f * alpha),
                    topLeft = Offset(w * 0.16f, h * 0.89f),
                    size = Size(w * 0.68f, h * 0.10f)
                )

                // Viewer silhouette (head + shoulders) peeking above backrest when occupied
                if (occupantName != null) {
                    // Shoulders
                    drawRoundRect(
                        color = silhouette,
                        topLeft = Offset(w * 0.30f, h * 0.21f),
                        size = Size(w * 0.40f, h * 0.22f),
                        cornerRadius = CornerRadius(14.dp.toPx(), 14.dp.toPx())
                    )
                    // Neck
                    drawRoundRect(
                        color = silhouetteHi,
                        topLeft = Offset(w * 0.46f, h * 0.16f),
                        size = Size(w * 0.08f, h * 0.08f),
                        cornerRadius = CornerRadius(3.dp.toPx(), 3.dp.toPx())
                    )
                    // Head
                    drawCircle(
                        color = silhouette,
                        radius = w * 0.095f,
                        center = Offset(w * 0.50f, h * 0.11f)
                    )
                }

                // Pedestal legs & feet
                drawRoundRect(
                    color = legColor,
                    topLeft = Offset(w * 0.27f, h * 0.76f),
                    size = Size(w * 0.055f, h * 0.16f),
                    cornerRadius = CornerRadius(2.dp.toPx(), 2.dp.toPx())
                )
                drawRoundRect(
                    color = legColor,
                    topLeft = Offset(w * 0.675f, h * 0.76f),
                    size = Size(w * 0.055f, h * 0.16f),
                    cornerRadius = CornerRadius(2.dp.toPx(), 2.dp.toPx())
                )
                drawRoundRect(
                    color = legColor,
                    topLeft = Offset(w * 0.22f, h * 0.90f),
                    size = Size(w * 0.15f, h * 0.035f),
                    cornerRadius = CornerRadius(2.dp.toPx(), 2.dp.toPx())
                )
                drawRoundRect(
                    color = legColor,
                    topLeft = Offset(w * 0.63f, h * 0.90f),
                    size = Size(w * 0.15f, h * 0.035f),
                    cornerRadius = CornerRadius(2.dp.toPx(), 2.dp.toPx())
                )

                // Left & right armrests
                drawRoundRect(
                    color = armBase,
                    topLeft = Offset(w * 0.13f, h * 0.54f),
                    size = Size(w * 0.12f, h * 0.24f),
                    cornerRadius = CornerRadius(5.dp.toPx(), 5.dp.toPx())
                )
                drawRoundRect(
                    color = armPad,
                    topLeft = Offset(w * 0.12f, h * 0.52f),
                    size = Size(w * 0.14f, h * 0.075f),
                    cornerRadius = CornerRadius(4.dp.toPx(), 4.dp.toPx())
                )
                drawRoundRect(
                    color = armBase,
                    topLeft = Offset(w * 0.75f, h * 0.54f),
                    size = Size(w * 0.12f, h * 0.24f),
                    cornerRadius = CornerRadius(5.dp.toPx(), 5.dp.toPx())
                )
                drawRoundRect(
                    color = armPad,
                    topLeft = Offset(w * 0.74f, h * 0.52f),
                    size = Size(w * 0.14f, h * 0.075f),
                    cornerRadius = CornerRadius(4.dp.toPx(), 4.dp.toPx())
                )

                // Tall plush velvet backrest
                drawRoundRect(
                    brush = Brush.verticalGradient(listOf(velvetTop, velvetMid, velvetBottom)),
                    topLeft = Offset(w * 0.22f, h * 0.22f),
                    size = Size(w * 0.56f, h * 0.58f),
                    cornerRadius = CornerRadius(15.dp.toPx(), 15.dp.toPx())
                )
                // Inner recessed cushion
                drawRoundRect(
                    color = Color.Black.copy(alpha = 0.18f * alpha),
                    topLeft = Offset(w * 0.29f, h * 0.30f),
                    size = Size(w * 0.42f, h * 0.42f),
                    cornerRadius = CornerRadius(10.dp.toPx(), 10.dp.toPx())
                )
                // Top rim highlight
                drawRoundRect(
                    color = velvetEdge,
                    topLeft = Offset(w * 0.22f, h * 0.22f),
                    size = Size(w * 0.56f, h * 0.58f),
                    cornerRadius = CornerRadius(15.dp.toPx(), 15.dp.toPx()),
                    style = androidx.compose.ui.graphics.drawscope.Stroke(width = 1.2.dp.toPx())
                )
            }

            if (occupantName == null && !dimmed) {
                Box(
                    modifier = Modifier
                        .offset(y = (-34).dp)
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(LiquidGlassFillStrong)
                        .border(1.dp, LiquidGlassBorderBrush, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "Add Friend",
                        tint = Color.White,
                        modifier = Modifier.size(17.dp)
                    )
                }
            }
        }

        if (!dimmed) {
            Spacer(Modifier.height(6.dp))
            LiquidGlassBox(
                shape = RoundedCornerShape(50),
                fill = Color(0x7A120E12),
                modifier = Modifier.padding(horizontal = 4.dp)
            ) {
                Text(
                    text = occupantName ?: seatLabel,
                    color = if (occupantName != null) Color.White else Color.White.copy(alpha = 0.72f),
                    fontSize = 11.sp,
                    fontWeight = if (occupantName != null) FontWeight.Medium else FontWeight.Normal,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                )
            }
        }
    }
}

fun formatTime(seconds: Double): String {
    val total = seconds.toLong().coerceAtLeast(0L)
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) {
        "$h:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}"
    } else {
        "$m:${s.toString().padStart(2, '0')}"
    }
}

fun truncateTitle(name: String?, maxChars: Int = 14): String {
    val clean = (name ?: "Movie").substringBeforeLast('.')
    return if (clean.length > maxChars) clean.take(maxChars) + "..." else clean
}

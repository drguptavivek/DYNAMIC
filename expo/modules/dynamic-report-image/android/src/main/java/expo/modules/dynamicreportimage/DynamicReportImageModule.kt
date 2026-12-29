package expo.modules.dynamicreportimage

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.math.roundToInt

class DynamicReportImageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DynamicReportImage")

    // Expo's async worker runs off the UI thread. Keep only one decode in flight
    // even when the worker selects multiple pages in quick succession.
    AsyncFunction("optimize") { sourceLocalFileUri: String ->
      synchronized(ReportImagePolicy) {
        try {
          optimize(sourceLocalFileUri)
        } catch (_: Exception) {
          null
        } catch (_: OutOfMemoryError) {
          null
        }
      }
    }
  }

  private fun optimize(value: String): String? {
    val context = appContext.reactContext ?: return null
    val source = ReportImagePolicy.source(context.filesDir, value) ?: return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(source.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    if (bounds.outMimeType != "image/jpeg" && (Build.VERSION.SDK_INT < 28 ||
        bounds.outMimeType !in listOf("image/png", "image/webp", "image/heif", "image/heic"))) return null

    val output = File.createTempFile("dynamic-report-", ".jpg", context.cacheDir)
    var keep = false
    var bitmap: Bitmap? = null
    try {
      val image = decode(source, maxOf(bounds.outWidth, bounds.outHeight)) ?: return null
      bitmap = image
      if (image.hasAlpha()) return null
      // Stream each attempt into the same cache file, never a full byte array.
      for (quality in intArrayOf(88, 83, 78)) {
        if (!output.outputStream().use { image.compress(Bitmap.CompressFormat.JPEG, quality, it) }) return null
        if (ReportImagePolicy.meetsTarget(output.length(), source.length())) break
      }
      if (output.length() !in 1L until source.length()) return null
      val uri = Uri.fromFile(output).toString()
      keep = true
      return uri
    } finally {
      bitmap?.recycle()
      if (!keep) output.delete()
    }
  }

  private fun decode(source: File, edge: Int): Bitmap? {
    if (Build.VERSION.SDK_INT >= 28) {
      // ImageDecoder applies EXIF rotation and mirroring before returning.
      return ImageDecoder.decodeBitmap(ImageDecoder.createSource(source)) { decoder, info, _ ->
        require(!info.isAnimated)
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        if (edge > ReportImagePolicy.LONG_EDGE) {
          val scale = ReportImagePolicy.LONG_EDGE.toDouble() / edge
          decoder.setTargetSize(maxOf(1, (info.size.width * scale).roundToInt()),
            maxOf(1, (info.size.height * scale).roundToInt()))
        }
      }
    }
    val orientation = ExifInterface(source.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
    val decoded = BitmapFactory.decodeFile(source.path, BitmapFactory.Options().apply {
      inSampleSize = ReportImagePolicy.sampleSize(edge)
    }) ?: return null
    var result: Bitmap? = null
    try {
      val matrix = Matrix()
      when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.setRotate(90f); matrix.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.setRotate(-90f); matrix.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
      }
      val factor = ReportImagePolicy.LONG_EDGE.toFloat() / maxOf(decoded.width, decoded.height)
      if (factor < 1f) matrix.postScale(factor, factor)
      result = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      return result
    } finally {
      if (result !== decoded) decoded.recycle()
    }
  }
}

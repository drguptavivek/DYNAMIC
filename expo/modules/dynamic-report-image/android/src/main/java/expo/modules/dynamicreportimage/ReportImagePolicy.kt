package expo.modules.dynamicreportimage

import java.io.File
import java.net.URI

internal object ReportImagePolicy {
  const val TARGET_BYTES = 100L * 1024
  const val LONG_EDGE = 2000

  fun source(documents: File, value: String): File? {
    val uri = URI(value)
    if (uri.scheme != "file" || uri.authority != null || uri.query != null || uri.fragment != null) return null
    val file = File(uri).canonicalFile
    return file.takeIf {
      it.startsWith(documents.canonicalFile) && it.isFile && it.length() > 0
    }
  }

  fun meetsTarget(encodedBytes: Long, sourceBytes: Long): Boolean =
    encodedBytes in 1L..TARGET_BYTES && encodedBytes < sourceBytes

  // Pre-Android 9 BitmapFactory rounds sample sizes down to a power of two.
  fun sampleSize(longEdge: Int): Int {
    var sample = 1
    while (longEdge / sample >= LONG_EDGE * 2) sample *= 2
    return sample
  }
}

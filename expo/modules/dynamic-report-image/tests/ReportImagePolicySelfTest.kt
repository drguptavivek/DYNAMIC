package expo.modules.dynamicreportimage

import java.io.File
import java.nio.file.Files

fun main() {
  val root = Files.createTempDirectory("report-image-policy").toFile()
  val docs = File(root, "files").apply { mkdir() }
  val original = File(docs, "report one.jpg")
  val outside = File(root, "files-other.jpg")
  try {
    original.createNewFile()
    check(ReportImagePolicy.source(docs, original.toURI().toString()) == null)
    for (size in listOf(20_000, 102_399, 102_400, 102_401)) {
      original.writeBytes(ByteArray(size))
      check(ReportImagePolicy.source(docs, original.toURI().toString()) == original.canonicalFile)
    }
    check(!ReportImagePolicy.meetsTarget(0, 20_000))
    check(!ReportImagePolicy.meetsTarget(22_000, 20_000))
    check(!ReportImagePolicy.meetsTarget(20_000, 20_000))
    check(ReportImagePolicy.meetsTarget(19_999, 20_000))
    check(ReportImagePolicy.meetsTarget(102_400, 102_401))
    check(!ReportImagePolicy.meetsTarget(102_401, 200_000))
    original.copyTo(outside)
    for (uri in listOf(outside.toURI().toString(), docs.toURI().toString() + "../files-other.jpg",
        "https://example.invalid/image", "file://remote/image", "content://external/image")) {
      check(ReportImagePolicy.source(docs, uri) == null)
    }
    for ((edge, expected) in mapOf(1 to 1, 2000 to 1, 3999 to 1, 4000 to 2, 7999 to 2, 8000 to 4, 65535 to 32)) {
      check(ReportImagePolicy.sampleSize(edge) == expected)
    }
    println("Report image private path, source size and sampled decode thresholds passed.")
  } finally {
    original.delete()
    outside.delete()
    docs.delete()
    root.delete()
  }
}

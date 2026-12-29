import { requireOptionalNativeModule } from "expo-modules-core";
import * as FileSystem from "expo-file-system/legacy";

const image = requireOptionalNativeModule("DynamicReportImage");

export async function prepare(uri) {
  return image?.optimize(uri);
}

export async function release(uri) {
  if (FileSystem.cacheDirectory && uri.startsWith(FileSystem.cacheDirectory + "dynamic-report-")) {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

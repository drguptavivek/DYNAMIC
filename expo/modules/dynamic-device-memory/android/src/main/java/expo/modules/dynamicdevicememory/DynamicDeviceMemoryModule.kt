package expo.modules.dynamicdevicememory

import android.app.ActivityManager
import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DynamicDeviceMemoryModule : Module() {
  private val manager: ActivityManager?
    get() = appContext.reactContext?.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager

  override fun definition() = ModuleDefinition {
    Name("DynamicDeviceMemory")

    Constant("totalMem") {
      val info = ActivityManager.MemoryInfo()
      manager?.getMemoryInfo(info)
      info.totalMem.toDouble()
    }

    Constant("isLowRamDevice") {
      manager?.isLowRamDevice ?: false
    }
  }
}

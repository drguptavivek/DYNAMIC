import { requireOptionalNativeModule } from "expo-modules-core";

// Choose once. Changing the page size during a session can disrupt worklist paging.
function selectPerformance(memory) {
  const gib = memory?.totalMem / 1024 ** 3;
  // System-reserved memory means marketed capacities rarely match the reported value.
  if (gib > 0 && gib <= 1.25) {
    return { worklistPageSize: 30, initialRows: 6, windowSize: 3, batchRows: 4, questionBatchSize: 4 };
  }
  if ((gib > 0 && gib <= 2.25) || memory?.isLowRamDevice === true) {
    return { worklistPageSize: 50, initialRows: 10, windowSize: 5, batchRows: 6, questionBatchSize: 8 };
  }
  return { worklistPageSize: 100, initialRows: 20, windowSize: 7, batchRows: 10, questionBatchSize: Infinity };
}

function readPerformance() {
  try {
    return selectPerformance(requireOptionalNativeModule("DynamicDeviceMemory"));
  } catch {
    // A device that cannot report its memory must still open the field app.
    return selectPerformance(null);
  }
}

export const devicePerformance = Object.freeze(readPerformance());

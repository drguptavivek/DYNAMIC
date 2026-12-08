export const PSF_ANSWER_CONFLICT_MESSAGE: string;
export function getPsfAnswerConflict(answers?: Record<string, unknown>): string | null;
export function calculatePsfTrackingDisposition(answers?: Record<string, unknown>): {
  disposition: "stopped" | "active";
  stopReason: string | undefined;
};

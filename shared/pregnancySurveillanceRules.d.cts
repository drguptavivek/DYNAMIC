export const PSF_ANSWER_CONFLICT_MESSAGE: string;
export function getPsfAnswerConflict(answers?: Record<string, unknown>): string | null;
export function calculatePsfTrackingDisposition(answers?: Record<string, unknown>): {
  disposition: "stopped" | "active";
  stopReason: string | undefined;
};

export function isPregnancySurveillanceAgeEligible(age: unknown): boolean;
export function isPsfAgeEligibleInState(state: any, womanId: string, currentAnswers?: Record<string, unknown>): boolean;

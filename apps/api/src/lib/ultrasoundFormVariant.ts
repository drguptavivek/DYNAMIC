import legacyUltrasoundForm from "./legacyUltrasoundForm.json";

export function isUploadOnlyUuf(answers: Record<string, unknown> | null | undefined): boolean {
  return answers?.uf_upload_only === true || !!answers && Object.prototype.hasOwnProperty.call(answers, "uf_ultrasound_reports");
}

export const legacyUltrasoundDefinition = legacyUltrasoundForm;

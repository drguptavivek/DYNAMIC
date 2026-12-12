export function applyReadOnlyFields(model, readOnlyFields) {
  if (!model || !Array.isArray(readOnlyFields)) {
    return;
  }

  // Older PSF definitions lock this even when no recorded spouse name exists.
  const psfHusband = model.getQuestionByName?.("psf_husband_name");
  if (psfHusband) psfHusband.readOnly = readOnlyFields.includes("psf_husband_name");

  for (const fieldName of readOnlyFields) {
    const question =
      typeof model.getQuestionByName === "function" ? model.getQuestionByName(fieldName) : null;
    if (question) {
      question.readOnly = true;
      continue;
    }

    for (const page of model.pages || []) {
      applyReadOnlyToElementTree(page.elements, fieldName);
    }
  }
}

function applyReadOnlyToElementTree(elements, fieldName) {
  if (!Array.isArray(elements)) {
    return false;
  }

  for (const element of elements) {
    if (element?.name === fieldName) {
      element.readOnly = true;
      return true;
    }

    if (
      applyReadOnlyToElementTree(element?.elements, fieldName) ||
      applyReadOnlyToElementTree(element?.templateElements, fieldName)
    ) {
      return true;
    }
  }

  return false;
}

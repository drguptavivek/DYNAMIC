// Revision evidence commits with the correction, so failed saves never spend the edit.
export function hasSavedPostSubmitEdit(db, responseId, formCode) {
  const table = ["HHQ", "BHQ"].includes(String(formCode).toUpperCase())
    ? "bhq_response_revisions" : "form_response_revisions";
  if (db.state) return (db.state[table] || []).some(row => row.response_id === responseId);
  if (!db.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table])) return false;
  return Boolean(db.getFirstSync(`SELECT 1 AS saved FROM ${table} WHERE response_id = ? LIMIT 1`, [responseId]));
}

export async function hasSavedFormEdit(response) {
  const { getDb } = await import("../tasks/taskSchema.js");
  return hasSavedPostSubmitEdit(getDb(), response.id, response.form_code);
}

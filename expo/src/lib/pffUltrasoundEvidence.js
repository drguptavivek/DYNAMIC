export function selectPffUltrasoundContext(rows, pregnancyId) {
  const own = pregnancyId ? rows.filter(row => row.pregnancy_id === pregnancyId || row.pef_pregnancy_id === pregnancyId) : [];
  const images = own.flatMap(row => (row.images || []).map(image => ({ ...image, form_response_id: row.form_response_id })));
  return { images, marked: own.some(row => row.dating_ultrasound_marked === true || row.dating_attachment_id && (row.images || []).some(image => image.attachment_id === row.dating_attachment_id)) };
}

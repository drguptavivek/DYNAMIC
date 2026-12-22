import React, { useEffect, useState } from "react";
import { Image, Text, View } from "react-native";
import { getPffUltrasoundContext } from "../../../modules/questionnaires/pffUltrasoundContext.js";
import { getDb } from "../../../modules/tasks/taskSchema.js";
import { getToken, refreshStoredSession } from "../../../modules/auth/authStore.js";
import { API_BASE_URL } from "../../../modules/sync/apiConfig.js";
import { getNativeFormText } from "../../../lib/nativeFormText.js";

function EvidenceImage({ image, question, locale }) {
  const [uri, setUri] = useState(image.local_uri || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setUri(image.local_uri || null); setFailed(false);
    if (image.local_uri || !image.content_path) return;
    let active = true, objectUrl;
    const device = getDb().getFirstSync("SELECT value FROM sync_meta WHERE key = ?", ["device_id"])?.value;
    (async () => {
      const url = `${API_BASE_URL}${image.content_path}?device_id=${encodeURIComponent(device || "")}`;
      const token = getToken();
      let response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (response.status === 401) {
        const refreshed = await refreshStoredSession(token);
        if (refreshed?.ok) response = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
      }
      return response;
    })()
      .then(response => { if (!response.ok) throw new Error("Image unavailable"); return response.blob(); })
      .then(blob => {
        if (typeof URL.createObjectURL === "function") {
          objectUrl = URL.createObjectURL(blob); if (active) setUri(objectUrl);
        } else {
          const reader = new FileReader(); reader.onload = () => { if (active) setUri(reader.result); }; reader.readAsDataURL(blob);
        }
      }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image.attachment_id, image.content_path, image.local_uri]);
  return <View>{uri && !failed ? <Image accessibilityLabel={getNativeFormText(question.survey, "pff_pef_ultrasound_image", "PEF ultrasound image", locale)} source={{ uri }} onError={() => setFailed(true)} style={{ width: "100%", height: 240, resizeMode: "contain" }} /> : <Text>{failed ? getNativeFormText(question.survey, "pff_ultrasound_image_unavailable", "Image unavailable. Connect and reopen the form.", locale) : getNativeFormText(question.survey, "pff_ultrasound_image_loading", "Loading ultrasound image...", locale)}</Text>}</View>;
}
export function PffUltrasoundEvidence({ question, locale, onChange }) {
  const pregnancyId = question.survey?.getValue("pff_pregnancy_id");
  const context = getPffUltrasoundContext(pregnancyId);
  const isStatus = question.name === "pff_ultrasound_form_already_been_filled";
  if (!isStatus && !context.images.length) return null;
  return <View style={{ gap: 12 }}>
    {!isStatus ? context.images.map(image => <EvidenceImage key={image.attachment_id} image={image} question={question} locale={locale} />) : null}
    {isStatus ? <Text style={{ color: context.marked ? "#15803d" : "#926300", backgroundColor: context.marked ? "#f0fdf4" : "#fffbeb", padding: 12, fontWeight: "700" }}>
      {context.marked ? getNativeFormText(question.survey, "pff_dating_ultrasound_marked", "Dating ultrasound is already marked.", locale) : getNativeFormText(question.survey, "pff_dating_ultrasound_unmarked", "Ask your scientist to mark the dating ultrasound of this person", locale)}
    </Text> : null}
  </View>;
}

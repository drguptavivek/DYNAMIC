import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Platform, Pressable, Text } from "react-native";
import * as Location from "expo-location";
import { requireOptionalNativeModule } from "expo";
import { createSystemLocationSource } from "../../../lib/systemLocationSource.js";

import { formatNativeFormText, getNativeFormText, NATIVE_FORM_TEXT } from "../../../lib/nativeFormText.js";
import { buildHouseholdMapsUrl, readHouseholdGps } from "../../../lib/householdGps.js";
import { startHouseholdGpsCapture } from "../../../lib/gpsCapture.js";
import { QuestionFrame, controlStyles } from "./QuestionFrame.js";

const nativeLocation = Platform.OS === "android" ? requireOptionalNativeModule("DynamicLocation") : null;

export function GpsRenderer({ locale, question, onChange }) {
  const [status, setStatus] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [bestAccuracy, setBestAccuracy] = useState(null);
  const activeCapture = useRef(null);
  const mounted = useRef(true);
  const currentQuestion = useRef(question);
  currentQuestion.current = question;
  const isCaptureControl = question.name === "hhq_gps_latitude";
  const readOnly = Boolean(question.isReadOnly || question.readOnly);
  const gps = readHouseholdGps(question.survey?.data);
  const text = (key) => getNativeFormText(question.survey, key, NATIVE_FORM_TEXT.HHQ[key], locale);

  useEffect(() => {
    mounted.current = true;
    setCapturing(false);
    setStatus("");
    setBestAccuracy(null);
    return () => {
      mounted.current = false;
      const operation = activeCapture.current;
      activeCapture.current = null;
      operation?.cancel();
    };
  }, [question]);

  async function capture() {
    if (readOnly || activeCapture.current) return;
    setCapturing(true);
    setStatus("gps_checking_services");
    setBestAccuracy(null);
    const source = Platform.OS === "android" ? createSystemLocationSource(Location, nativeLocation) : Location;
    const operation = startHouseholdGpsCapture(source, {
      onRequestingPermission: () => { if (mounted.current && currentQuestion.current === question) setStatus("requesting_location_permission"); },
      onCheckingSettings: () => { if (mounted.current && currentQuestion.current === question) setStatus("gps_checking_services"); },
      onWaiting: progress => {
        if (mounted.current && currentQuestion.current === question) {
          setStatus("gps_waiting_for_accuracy");
          if (Number.isFinite(progress?.accuracy)) setBestAccuracy(Math.ceil(progress.accuracy));
        }
      },
    });
    activeCapture.current = operation;
    try {
      const result = await operation.promise;
      if (!mounted.current || currentQuestion.current !== question || activeCapture.current !== operation || question.isReadOnly || question.readOnly || question.isVisible === false) return;
      // Update only GPS answers in one synchronous turn; bulk merges reload every question and bypass draft events.
      question.survey.setValue("hhq_gps_longitude", result.longitude);
      question.survey.setValue("hhq_gps_latitude", result.latitude);
      setStatus("gps_captured_from_this_device");
      onChange?.();
    } catch (error) {
      if (mounted.current && currentQuestion.current === question && activeCapture.current === operation) {
        setStatus(NATIVE_FORM_TEXT.HHQ[error.message] ? error.message : "gps_capture_failed");
        if (["gps_services_disabled", "gps_precise_location_required", "gps_device_settings_required"].includes(error.message)) {
          Alert.alert(text("capture_gps"), text(error.message), [
            { text: getNativeFormText(question.survey, "popup_ok", "OK", locale) },
          ]);
        }
      }
    } finally {
      if (activeCapture.current === operation) {
        activeCapture.current = null;
        if (mounted.current && currentQuestion.current === question) setCapturing(false);
      }
    }
  }

  async function openMap() {
    const url = buildHouseholdMapsUrl(readHouseholdGps(question.survey?.data));
    if (!url) return;
    try { await Linking.openURL(url); }
    catch { if (mounted.current) setStatus("gps_maps_unavailable"); }
  }

  return (
    <QuestionFrame locale={locale} question={question} tone="display">
      {isCaptureControl && gps ? <>
        <Text>{text("gps_latitude")}: {gps.latitude}</Text>
        <Text>{text("gps_longitude")}: {gps.longitude}</Text>
      </> : <Text>{question.value === undefined || question.value === null ? text("not_captured") : String(question.value)}</Text>}
      {isCaptureControl && !readOnly ? (
        <Pressable onPress={capture} disabled={capturing} accessibilityRole="button"
          accessibilityState={{ disabled: capturing, busy: capturing }} style={[controlStyles.button, { flexDirection: "row", gap: 8 }]}>
          {capturing ? <ActivityIndicator color="#ffffff" /> : null}
          <Text style={controlStyles.buttonText}>{text(capturing ? "gps_capturing" : "capture_gps")}</Text>
        </Pressable>
      ) : null}
      {capturing ? <Pressable accessibilityRole="button" onPress={() => activeCapture.current?.cancel()} style={controlStyles.button}>
        <Text style={controlStyles.buttonText}>{text("gps_cancel_capture")}</Text>
      </Pressable> : null}
      {isCaptureControl && gps ? <Pressable accessibilityRole="button" onPress={openMap} style={controlStyles.button}>
        <Text style={controlStyles.buttonText}>{text("gps_open_google_maps")}</Text>
      </Pressable> : null}
      {status ? <Text accessibilityLiveRegion="polite" style={controlStyles.status}>{text(status)}</Text> : null}
      {bestAccuracy !== null && ["gps_waiting_for_accuracy", "gps_accuracy_not_reached"].includes(status) ?
        <Text accessibilityLiveRegion="polite" style={controlStyles.status}>{formatNativeFormText(question.survey,
          "gps_reported_accuracy", NATIVE_FORM_TEXT.HHQ.gps_reported_accuracy, { accuracy: bestAccuracy }, locale)}</Text> : null}
    </QuestionFrame>
  );
}

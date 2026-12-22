import { resolveContextualUufCorrection } from "../lib/pregnantWomen.js";
import { listPregnantWomen } from "../modules/pregnancies/pregnantWomenRepository.js";
/**
 * Routes questionnaire launches to either the native HHQ flow or the generic form dashboard.
 */
import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { getRuntimeFormByCode } from "../data/runtimeFormCatalog.js";
import { getFormDisplayCode } from "../lib/formDisplayCodes.js";
import { QuestionnaireDashboard } from "../modules/questionnaires/QuestionnaireDashboard.js";
import { HouseholdModule } from "../modules/households/HouseholdModule.js";
import { getFormResponseById, getTask } from "../modules/tasks/taskRepository.js";
import { confirmBhqDownstreamStart } from "../modules/questionnaires/bhqDownstreamEditGuard.js";
import { getTaskOpenBlockReason } from "../modules/worklist/taskOpenPolicy.js";
import { getBhqEditWindowEligibility, normalizeEditableFormCode } from "../modules/questionnaires/bhqEditWindow.js";
import {
  buildWqVisitorCorrectionDraftId,
  canCorrectExcludedWqResponse,
  getWqVisitorCorrectionDraftId,
} from "../modules/questionnaires/wqVisitorExclusion.js";
import { useFieldApp } from "./FieldAppProvider.js";
import { FieldAppShell } from "./FieldAppShell.js";

function normalizeSearchParam(value) {
  return Array.isArray(value) ? value[0] : value;
}

function resolveRouteTask(taskId) {
  const normalizedTaskId = normalizeSearchParam(taskId);
  if (!normalizedTaskId) return null;
  return getTask(normalizedTaskId);
}

export function QuestionnaireRouteScreen({ correctionResponseId, draftId, formCode, mode, openKey, taskId }) {
  const app = useFieldApp();
  const normalizedFormCode = String(formCode || "").toUpperCase();
  const form = useMemo(() => getRuntimeFormByCode(normalizedFormCode), [normalizedFormCode]);
  const route = { view: "questionnaire", formCode: normalizedFormCode, mode };
  const title = getFormDisplayCode(normalizedFormCode) || "Questionnaire";
  const isEntryRoute = mode === "new";
  const normalizedTaskId = normalizeSearchParam(taskId);
  const normalizedCorrectionResponseId = normalizeSearchParam(correctionResponseId);
  const routeTaskContext = useMemo(() => resolveRouteTask(normalizedTaskId), [normalizedTaskId]);
  const contextualCorrectionTask = useMemo(() => normalizedFormCode==='UF' && normalizedCorrectionResponseId
    ? resolveContextualUufCorrection(getFormResponseById(normalizedCorrectionResponseId),app.user,listPregnantWomen(app.user)) : null,
    [normalizedFormCode,normalizedCorrectionResponseId,app.user]);
  const taskContext = contextualCorrectionTask || (
    normalizedTaskId && app.currentTaskContext?.id !== normalizedTaskId
      ? routeTaskContext || app.currentTaskContext
      : app.currentTaskContext || routeTaskContext);
  const isContextualUuf = Boolean(contextualCorrectionTask) || normalizedFormCode==='UF' && taskContext?.contextual_action==='uuf_upload' && listPregnantWomen(app.user).some(row=>row.pregnancy_id===taskContext.pregnancy_id&&!row.has_ultrasound_images);
  const hasValidTaskContext = Boolean(taskContext?.id) || isContextualUuf;
  const isHhqHouseholdEntry = normalizedFormCode === "HHQ";
  const isBhqCorrection = isHhqHouseholdEntry && Boolean(normalizedCorrectionResponseId);
  const correctionKey = normalizedCorrectionResponseId
    ? `${normalizedCorrectionResponseId}:${normalizedFormCode}:${app.user?.user_id || app.user?.id || ""}:${taskContext?.id || ""}:${taskContext?.household_id || ""}` : null;
  const [correctionAccess, setCorrectionAccess] = useState(null);
  useEffect(() => {
    if (!correctionKey) return;
    let active = true;
    async function checkCorrection() {
      const freshResponse = getFormResponseById(normalizedCorrectionResponseId);
      const userId = app.user?.user_id || app.user?.id;
      const sameCode = normalizeEditableFormCode(freshResponse?.form_code) === normalizeEditableFormCode(normalizedFormCode);
      const owned = freshResponse && userId && String(freshResponse.user_id) === String(userId) && sameCode
        && freshResponse.household_id && taskContext?.household_id
        && String(freshResponse.household_id) === String(taskContext.household_id)
        && normalizeEditableFormCode(taskContext.task_type) === normalizeEditableFormCode(normalizedFormCode)
        && (!freshResponse.task_id || String(freshResponse.task_id) === String(taskContext.id))
        && (!taskContext.assigned_locality_code || String(taskContext.assigned_locality_code).padStart(2, "0") === String(freshResponse.locality_code).padStart(2, "0"))
        && (!app.user?.site_id || Number(app.user.site_id) === Number(freshResponse.site_id))
        && (!freshResponse.subject_id || String(freshResponse.subject_id) === String(taskContext.subject_id));
      const eligibility = owned ? await getBhqEditWindowEligibility(freshResponse, { userId }) : { eligible: false };
      let context = null;
      if (eligibility.eligible) {
        const answers = typeof freshResponse.answers_json === "string"
          ? JSON.parse(freshResponse.answers_json) : freshResponse.answers_json || {};
        context = { ...(isBhqCorrection ? {} : { kind: "post_submit" }), responseId: freshResponse.id, answers, submittedAt: freshResponse.submitted_at };
      } else if (owned && eligibility.reason === "missing_record" && canCorrectExcludedWqResponse(freshResponse)) {
        // Existing visitor corrections without a grant retain their original, non-renewable deadline.
        context = { responseId: freshResponse.id,
          draftId: getWqVisitorCorrectionDraftId(freshResponse) || buildWqVisitorCorrectionDraftId(freshResponse.id),
          answers: freshResponse.answers_json || {}, submittedAt: freshResponse.submitted_at };
      }
      if (active) setCorrectionAccess({ key: correctionKey, context });
    }
    checkCorrection().catch(() => { if (active) setCorrectionAccess({ key: correctionKey, context: null }); });
    return () => { active = false; };
  }, [correctionKey]);
  const correctionContext = correctionAccess?.key === correctionKey ? correctionAccess?.context : null;
  const downstreamGuardKey = isEntryRoute && !normalizedCorrectionResponseId && hasValidTaskContext && form && !isContextualUuf
    ? `${taskContext.id}:${taskContext.household_id}:${app.user?.user_id || app.user?.id || app.user?.username || ""}`
    : null;
  const [downstreamAccess, setDownstreamAccess] = useState(null);
  useEffect(() => {
    if (!downstreamGuardKey || app.clockGuard?.status === "blocked") return;
    let active = true;
    async function checkDownstream() {
      const freshTask = getTask(taskContext.id) || taskContext;
      const reason = !form ? "This form is not available on this device."
        : normalizeEditableFormCode(freshTask.task_type) !== normalizeEditableFormCode(normalizedFormCode)
          ? "This task belongs to a different form."
          : getTaskOpenBlockReason(freshTask);
      if (reason) {
        if (active) setDownstreamAccess({ key: downstreamGuardKey, allowed: false, error: reason });
        return;
      }
      const allowed = await confirmBhqDownstreamStart({ task: freshTask, user: app.user, locale: app.locale });
      if (active) setDownstreamAccess({ key: downstreamGuardKey, allowed });
    }
    checkDownstream().catch((error) => { if (active) setDownstreamAccess({ key: downstreamGuardKey, allowed: false, error: error.message }); });
    return () => { active = false; };
  }, [downstreamGuardKey, app.clockGuard?.status]);

  if (downstreamGuardKey && (downstreamAccess?.key !== downstreamGuardKey || !downstreamAccess.allowed)) {
    return (
      <FieldAppShell route={route} title={title}>
        <BlockedPanel
          title={downstreamAccess?.key === downstreamGuardKey ? "Form not opened" : "Checking linked form editing period"}
          message={downstreamAccess?.key === downstreamGuardKey
            ? downstreamAccess.error || "Opening was cancelled. Return to the worklist when ready to continue."
            : "Please wait before entering this form."}
        />
      </FieldAppShell>
    );
  }

  if (normalizedCorrectionResponseId && correctionAccess?.key !== correctionKey) {
    return <FieldAppShell route={route} title={title}><BlockedPanel title="Checking linked form editing period" message="Please wait before editing this form." /></FieldAppShell>;
  }

  if (normalizedCorrectionResponseId && !correctionContext) {
    return (
      <FieldAppShell route={route} title={title}>
        <BlockedPanel
          title="Correction period ended"
          message={isBhqCorrection
            ? "This BHQ cannot be edited. Its editing period ended, a linked form was started, or it is no longer available to this user."
            : "This form cannot be edited. Its editing period ended, a linked form was started, or it is no longer available to this user."}
        />
      </FieldAppShell>
    );
  }

  if (!form) {
    return (
      <FieldAppShell route={route} title={title}>
        <BlockedPanel title="Form not found" message="This questionnaire is not available on this device." />
      </FieldAppShell>
    );
  }

  if (isEntryRoute && app.clockGuard?.status === "blocked") {
    return (
      <FieldAppShell route={route} title={title}>
        <BlockedPanel title="Correct device date and time" message={app.clockGuard.message} />
      </FieldAppShell>
    );
  }

  if (isEntryRoute && !hasValidTaskContext && !isHhqHouseholdEntry) {
    return (
      <FieldAppShell route={route} title={title}>
        <BlockedPanel
          title="Open from worklist"
          message="This form requires a scheduled task or valid contextual trigger before entry."
        />
      </FieldAppShell>
    );
  }

  if (isEntryRoute && isHhqHouseholdEntry) {
    return (
      <FieldAppShell route={route} title={title} topBarCollapsed>
        <HouseholdModule
          key={normalizeSearchParam(openKey) || `${normalizedTaskId || ""}-${normalizeSearchParam(draftId) || ""}`}
          locale={app.locale}
          mode="new"
          onLocaleChange={app.setLocale}
          user={app.user}
          localities={app.localities}
          selectedLocalityCode={app.selectedLocalityCode}
          taskContext={taskContext}
          correctionContext={correctionContext}
          draftId={normalizeSearchParam(draftId)}
          onDataSynced={app.refreshLocalities}
          onDraftSaved={app.notifyTaskWorklistChanged}
          onOpenTask={app.openFormFromTask}
        />
      </FieldAppShell>
    );
  }

  return (
    <FieldAppShell route={route} title={title} topBarCollapsed={isEntryRoute}>
      <QuestionnaireDashboard
        key={`${normalizedFormCode}-${mode}-${normalizeSearchParam(openKey) || ""}-${normalizedTaskId || ""}-${normalizeSearchParam(draftId) || ""}-${normalizedCorrectionResponseId || ""}`}
        formCode={normalizedFormCode}
        locale={app.locale}
        mode={mode}
        onLocaleChange={app.setLocale}
        taskContext={taskContext}
        prefillData={taskContext?.contextual_action === "uuf_upload" ? { uf_pregnancy_id: taskContext.pregnancy_id, uf_upload_only: true } : app.prefillData}
        readOnlyFields={taskContext?.contextual_action === "uuf_upload" ? ["uf_pregnancy_id"] : app.readOnlyFields}
        user={app.user}
        allowNewResponse={false}
        correctionContext={correctionContext}
        onDraftSaved={app.notifyTaskWorklistChanged}
      />
    </FieldAppShell>
  );
}

function BlockedPanel({ title, message }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.panel}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.message}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    padding: 22,
  },
  panel: {
    gap: 8,
    padding: 18,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
    color: "#17202a",
  },
  message: {
    fontSize: 14,
    color: "#667085",
  },
});

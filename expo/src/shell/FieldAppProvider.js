import { listPregnantWomen, contextualUufEntry } from "../modules/pregnancies/pregnantWomenRepository.js";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { Alert, AppState } from "react-native";

import { getHouseholdContextSync } from "../lib/householdSync.js";
import { buildPrefillForTask } from "../lib/prefillMapper.js";
import * as appLockStore from "../modules/auth/appLockStore.js";
import {
  clearAppLockMediaActivityReturnGrace,
  getAppLockMediaActivityGraceMs,
  markAppLockMediaActivityBackground,
  subscribeAppLockMediaActivity,
} from "../modules/auth/appLockMediaActivity.js";
import * as authStore from "../modules/auth/authStore.js";
import { initializeHouseholdRepository, listLocalities } from "../modules/households/householdRepository.js";
import * as syncService from "../modules/sync/syncService.js";
import { initTaskDb } from "../modules/tasks/taskSchema.js";
import { getTask } from "../modules/tasks/taskRepository.js";
import { getTaskOpenBlockReason } from "../modules/worklist/taskOpenPolicy.js";
import { getRuntimeFormByCode } from "../data/runtimeFormCatalog.js";
import { normalizeEditableFormCode } from "../modules/questionnaires/bhqEditWindow.js";
import { confirmBhqDownstreamStart } from "../modules/questionnaires/bhqDownstreamEditGuard.js";
import { getRouteForTaskForm } from "../navigation/appNavigation.js";
import { ROUTES, setNavigationHandler } from "../navigation/routes.js";
import { loadLocalePreference, saveLocalePreference } from "../modules/preferences/localePreference.js";
import { evaluateDeviceClock } from "../modules/sync/trustedClock.js";
import { configurePerfLog, startTiming } from "../lib/perfLog.js";
import * as Application from "expo-application";
import { refreshSameSessionUser, stabilizeClockGuard } from "./fieldAppProviderStability.js";

const FieldAppContext = createContext(null);

export function FieldAppProvider({ children }) {
  const router = useRouter();
  const [locale, setLocaleState] = useState("default");
  // The chosen questionnaire language is a device preference: every form
  // opens in it until it is switched again, including after a restart.
  const setLocale = useCallback((nextLocale) => {
    const normalized = String(nextLocale || "default");
    setLocaleState(normalized);
    saveLocalePreference(normalized);
  }, []);
  const [user, setUser] = useState(null);
  const [taskDbReady, setTaskDbReady] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const [showTaskModal, setShowTaskModal] = useState(false);
  const openTaskIdRef = useRef(null);
  const openingTaskFormRef = useRef(false);
  const [taskWorklistRevision, setTaskWorklistRevision] = useState(0);
  const [currentTaskContext, setCurrentTaskContext] = useState(null);
  const [prefillData, setPrefillData] = useState(null);
  const [readOnlyFields, setReadOnlyFields] = useState(null);
  const [selectedLocalityCode, setSelectedLocalityCode] = useState("");
  const [localities, setLocalities] = useState([]);
  const [clockStatus, setClockStatus] = useState(null);
  // Device clock guard: "blocked" when the clock has been moved back (or is
  // far behind the server), "warning" when far ahead. See trustedClock.js.
  const [clockGuard, setClockGuard] = useState({ status: "ok", message: "", skewMs: 0 });
  const refreshClockGuard = useCallback(async () => {
    try {
      const status = syncService.getClockStatus();
      const result = await evaluateDeviceClock({
        serverDeltaMs: typeof status?.deltaMs === "number" ? status.deltaMs : null,
      });
      setClockGuard((previous) => stabilizeClockGuard(previous, result));
      return result;
    } catch (error) {
      console.warn("Could not evaluate device clock:", error);
      return { status: "ok", message: "", skewMs: 0 };
    }
  }, []);
  const [appLockReady, setAppLockReady] = useState(false);
  const [appLocked, setAppLocked] = useState(false);
  const [appLockConfigured, setAppLockConfigured] = useState(false);
  const [appLockBiometricAvailable, setAppLockBiometricAvailable] = useState(false);
  const [appLockBiometricEnabled, setAppLockBiometricEnabled] = useState(false);
  const appLockTimerRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);
  const checkingServerTime = useRef(false);
  const recheckClockWarning = useCallback(async () => {
    const guard = await refreshClockGuard();
    if (checkingServerTime.current || !authStore.getToken() ||
        (guard.status === "ok" && !syncService.getClockStatus()?.shouldWarn)) return;
    checkingServerTime.current = true;
    try {
      // No study-data sync or edit-window lock. Keep the old guard offline.
      const current = await syncService.refreshServerClock({ quick: true });
      setClockStatus(current);
    } catch {
      // Retry on the next foreground check without interrupting offline work.
    } finally {
      checkingServerTime.current = false;
    }
  }, [refreshClockGuard]);

  const initializeAppLock = useCallback(async (nextUser) => {
    // Close the authenticated surface synchronously before any secure-store or
    // biometric lookup can yield back to React after login/session restore.
    setAppLockReady(false);
    setAppLocked(true);
    const configured = await appLockStore.isLockConfiguredForUser(nextUser);
    const biometricStatus = await appLockStore.getBiometricStatus();
    const biometricEnabled = await appLockStore.isBiometricUnlockEnabledForUser(nextUser);
    const biometricAvailable = Boolean(biometricStatus.available && biometricStatus.enrolled);
    setAppLockConfigured(configured);
    setAppLockBiometricAvailable(biometricAvailable);
    setAppLockBiometricEnabled(Boolean(configured && biometricEnabled && biometricAvailable));
    // Every authenticated entry point must pass through local PIN setup or
    // unlock. Login must never make cached study data directly visible.
    setAppLockReady(true);
  }, []);

  const clearFormContext = useCallback(() => {
    setCurrentTaskContext(null);
    setPrefillData(null);
    setReadOnlyFields(null);
    setClockStatus(syncService.getClockStatus());
  }, []);

  const refreshLocalities = useCallback(async () => {
    await initializeHouseholdRepository();
    setLocalities(await listLocalities());
    const storedUser = authStore.getUser();
    setUser((previous) => refreshSameSessionUser(previous, storedUser));
  }, []);

  const login = useCallback(async (username, password) => {
    const result = await authStore.login(username, password);
    if (result.ok) {
      setUser(result.user);
      await initializeAppLock(result.user);
    }
    return result;
  }, [initializeAppLock]);

  const loginWithQrPayload = useCallback(async (qrPayload) => {
    const result = await authStore.loginWithQrPayload(qrPayload);
    if (result.ok) {
      setUser(result.user);
      await initializeAppLock(result.user);
    }
    return result;
  }, [initializeAppLock]);

  const logout = useCallback(async () => {
    const logoutUser = user;
    try {
      await appLockStore.clearLockForUser(logoutUser);
    } catch (error) {
      console.warn("Could not clear app lock during logout:", error);
    }
    try {
      await authStore.logout();
    } catch {
      Alert.alert("Device cleanup incomplete", "You have been signed out. HDSS data could not be cleared; retry signing in to complete device cleanup before using the app.");
    }
    setUser(null);
    setAppLocked(false);
    setAppLockConfigured(false);
    setAppLockBiometricEnabled(false);
    setAppLockReady(true);
    setSelectedTask(null);
    setShowTaskModal(false);
    openTaskIdRef.current = null;
    setTaskWorklistRevision((revision) => revision + 1);
    setSelectedLocalityCode("");
    setLocalities([]);
    clearFormContext();
  }, [clearFormContext, user]);

  const configureAppLock = useCallback(async (pin, options = {}) => {
    if (!user) {
      return { ok: false, error: "Login is required before setting an app lock" };
    }
    try {
      const record = await appLockStore.configureLockForUser(user, pin, {
        biometricEnabled: Boolean(options.biometricEnabled && appLockBiometricAvailable),
      });
      setAppLockConfigured(true);
      setAppLockBiometricEnabled(Boolean(record.biometric_enabled && appLockBiometricAvailable));
      setAppLocked(false);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }, [appLockBiometricAvailable, user]);

  const unlockAppWithPin = useCallback(async (pin) => {
    if (!user) return { ok: false, error: "Login is required" };
    const ok = await appLockStore.verifyPinForUser(user, pin);
    if (ok) {
      setAppLocked(false);
      void authStore.renewSessionAfterUnlock().catch((error) => console.warn("Session renewal failed:", error));
      return { ok: true };
    }
    return { ok: false, error: "PIN did not match" };
  }, [user]);

  const unlockAppWithBiometrics = useCallback(async () => {
    if (!user) return { ok: false, error: "Login is required" };
    const result = await appLockStore.unlockWithBiometrics(user);
    if (result.ok) {
      setAppLocked(false);
      void authStore.renewSessionAfterUnlock().catch((error) => console.warn("Session renewal failed:", error));
      return { ok: true };
    }
    if (result.reason === "not_configured") {
      setAppLockBiometricEnabled(false);
      return { ok: false, error: "Biometric unlock is not enabled for this app PIN" };
    }
    if (result.reason === "unavailable") {
      setAppLockBiometricAvailable(false);
      setAppLockBiometricEnabled(false);
      return { ok: false, error: "Biometric unlock is not available on this device" };
    }
    return { ok: false, error: "Biometric unlock was not completed" };
  }, [user]);

  const unlockAppWithPassword = useCallback(async (password) => {
    if (!user) return { ok: false, error: "Login is required" };
    const username = user.username || user.email;
    if (!username || !password) {
      return { ok: false, error: "Enter your login password" };
    }

    const result = await authStore.login(username, password);
    if (!result.ok) {
      return { ok: false, error: result.error || "Password did not match" };
    }

    setUser(result.user);
    setAppLocked(false);
    return { ok: true };
  }, [user]);

  const changeAppPinWithPassword = useCallback(async (password, newPin) => {
    if (!user) return { ok: false, error: "Login is required" };
    const username = user.username || user.email;
    if (!username || !password) {
      return { ok: false, error: "Enter your login password" };
    }

    const loginResult = await authStore.login(username, password);
    if (!loginResult.ok) {
      return { ok: false, error: loginResult.error || "Password did not match" };
    }

    try {
      const existingRecord = await appLockStore.readLockRecord();
      const lockUserId = appLockStore.getLockUserId(loginResult.user);
      const record = await appLockStore.configureLockForUser(loginResult.user, newPin, {
        biometricEnabled: Boolean(
          existingRecord?.user_id === lockUserId && existingRecord.biometric_enabled,
        ),
      });
      setUser(loginResult.user);
      setAppLockConfigured(true);
      setAppLockBiometricEnabled(Boolean(record.biometric_enabled && appLockBiometricAvailable));
      setAppLocked(false);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }, [appLockBiometricAvailable, user]);

  const setAppLockBiometricPreference = useCallback(async (enabled) => {
    if (!user) return { ok: false, error: "Login is required" };
    const result = await appLockStore.setBiometricUnlockForUser(user, enabled);
    if (!result.ok) {
      if (result.reason === "not_configured") {
        setAppLockBiometricEnabled(false);
        return { ok: false, error: "Create an app PIN before enabling biometric unlock" };
      }
      if (result.reason === "unavailable") {
        setAppLockBiometricAvailable(false);
        setAppLockBiometricEnabled(false);
        return { ok: false, error: "Biometric unlock is not available on this device" };
      }
      return { ok: false, error: "Could not update biometric unlock" };
    }
    const nextEnabled = Boolean(result.record?.biometric_enabled && appLockBiometricAvailable);
    setAppLockBiometricEnabled(nextEnabled);
    return { ok: true, enabled: nextEnabled };
  }, [appLockBiometricAvailable, user]);

  const openTask = useCallback((task) => {
    if (!task) return;
    const taskId = task.id || task.task_id || task.task_key;
    if (openTaskIdRef.current) return;
    openTaskIdRef.current = taskId || "open";
    setSelectedTask(task);
    setShowTaskModal(true);
  }, []);

  const closeTaskModal = useCallback(() => {
    setShowTaskModal(false);
    setSelectedTask(null);
    openTaskIdRef.current = null;
  }, []);

  const notifyTaskWorklistChanged = useCallback(() => {
    setTaskWorklistRevision((revision) => revision + 1);
  }, []);

  const openContextualUuf = useCallback(async (pregnancyId) => {
    const row=listPregnantWomen(user).find(row=>row.pregnancy_id===pregnancyId&&!row.has_ultrasound_images);
    if(!row){Alert.alert("UUF unavailable","Sync and refresh the pregnant women list.");return;}
    const guard=await refreshClockGuard();if(guard.status==='blocked'){Alert.alert('Correct device date and time',guard.message);return;}
    const context=contextualUufEntry(row);
    try { if(!await confirmBhqDownstreamStart({task:context,user,locale}))return; }
    catch(error){Alert.alert("Could not open form",error.message);return;}
    setCurrentTaskContext(context);setPrefillData({uf_pregnancy_id:row.pregnancy_id,uf_upload_only:true});setReadOnlyFields(['uf_pregnancy_id']);
    router.push(`/questionnaires/UF/new?openKey=${Date.now()}`);
  },[user,refreshClockGuard,router,locale]);

  const openFormFromTask = useCallback(async (task) => {
    if (!task || openingTaskFormRef.current) return;
    openingTaskFormRef.current = true;
    const endOpen = startTiming("task.open", { form: task.task_type });
    try {
      const guard = await refreshClockGuard();
      if (guard.status === "blocked") throw new Error(guard.message);
      const latestTask = getTask(task.id || task.task_id || task.task_key) || task;
      const blockReason = getTaskOpenBlockReason(latestTask) ||
        (!getRuntimeFormByCode(normalizeEditableFormCode(latestTask.task_type)) ? "This form is not available on this device." : null);
      if (blockReason) throw new Error(blockReason);
      if (!await confirmBhqDownstreamStart({ task: latestTask, user, locale })) return;

      // Restore the validated draft once in the destination, not before navigation too.
      const taskForOpen = { ...latestTask, active_draft_id: task.active_draft_id || latestTask.active_draft_id || null };
      let prefill = null, roFields = null;
      if (taskForOpen.household_id) {
        const memberId = taskForOpen.household_member_id || taskForOpen.woman_id || taskForOpen.subject_id;
        const context = getHouseholdContextSync(taskForOpen.household_id, memberId);
        const result = buildPrefillForTask(taskForOpen, context.household, context.member);
        prefill = result.prefill;
        roFields = result.readOnlyFields;
      }
      const route = getRouteForTaskForm(taskForOpen);
      setCurrentTaskContext(taskForOpen);
      setPrefillData(prefill);
      setReadOnlyFields(roFields);
      setShowTaskModal(false);
      setSelectedTask(null);
      openTaskIdRef.current = null;
      router.push(route);
      endOpen({ ok: true });
    } catch (error) {
      endOpen({ ok: false, error: error?.message });
      Alert.alert("Could not open form", error?.message || "Please try opening this task again. Your saved answers remain on this device.");
    } finally {
      openingTaskFormRef.current = false;
    }
  }, [refreshClockGuard, router, user, locale]);

  useEffect(() => {
    setNavigationHandler((route, options = {}) => {
      if (options.replace !== false) {
        // A form is pushed above Worklist. Replacing it with another Worklist
        // would retain one list, timer and set of listeners per interview.
        if (route === ROUTES.worklist) {
          notifyTaskWorklistChanged();
          router.dismissTo(route);
          return;
        }
        router.replace(route);
        return;
      }
      router.push(route);
    });
    return () => setNavigationHandler(null);
  }, [router, notifyTaskWorklistChanged]);

  useEffect(() => {
    async function initApp() {
      const endInit = startTiming("app.init");
      try {
        configurePerfLog({ appVersion: Application.nativeApplicationVersion || "" });
        initTaskDb();
        setTaskDbReady(true);
        setLocaleState(await loadLocalePreference());
        await refreshClockGuard();

        const restoreUser = await authStore.restoreSession();
        if (restoreUser) {
          setUser(restoreUser);
          await initializeAppLock(restoreUser);
        } else {
          setAppLockReady(true);
        }

        await refreshLocalities();
        setClockStatus(syncService.getClockStatus());
        endInit({ ok: true, loggedIn: Boolean(restoreUser) });
      } catch (error) {
        console.error("App init error:", error);
        endInit({ ok: false });
      }
    }

    initApp();
  }, [initializeAppLock, refreshClockGuard, refreshLocalities]);

  useEffect(() => {
    configurePerfLog({ deviceId: user?.device_id || "" });
  }, [user?.device_id]);

  useEffect(() => {
    const cancelPendingAppLock = () => {
      if (appLockTimerRef.current !== null) {
        clearTimeout(appLockTimerRef.current);
        appLockTimerRef.current = null;
      }
    };
    const scheduleBackgroundAppLock = () => {
      cancelPendingAppLock();
      if (appStateRef.current === "active" || !user || !appLockConfigured) return;
      const mediaGraceMs = getAppLockMediaActivityGraceMs();
      if (mediaGraceMs > 0) {
        appLockTimerRef.current = setTimeout(() => {
          appLockTimerRef.current = null;
          if (appStateRef.current !== "active") setAppLocked(true);
        }, mediaGraceMs);
        return;
      }
      setAppLocked(true);
    };
    const subscription = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;
      if (nextState === "active") {
        cancelPendingAppLock();
        clearAppLockMediaActivityReturnGrace();
        // Coming back from Settings is exactly when the date may have changed.
        recheckClockWarning();
        return;
      }
      markAppLockMediaActivityBackground();
      scheduleBackgroundAppLock();
    });
    const unsubscribeMediaActivity = subscribeAppLockMediaActivity(scheduleBackgroundAppLock);
    return () => {
      cancelPendingAppLock();
      subscription.remove();
      unsubscribeMediaActivity();
    };
  }, [user, appLockConfigured, recheckClockWarning]);

  // Re-check periodically while the app is open, and whenever a sync brings
  // a fresh server/device delta.
  useEffect(() => {
    if (!user) return;
    recheckClockWarning();
    const interval = setInterval(() => {
      if (appStateRef.current === "active") recheckClockWarning();
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [user, recheckClockWarning]);
  useEffect(() => {
    refreshClockGuard();
  }, [clockStatus, refreshClockGuard]);

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      user,
      login,
      loginWithQrPayload,
      logout,
      taskDbReady,
      selectedTask,
      showTaskModal,
      taskWorklistRevision,
      closeTaskModal,
      notifyTaskWorklistChanged,
      openTask,
      openFormFromTask,
      openContextualUuf,
      currentTaskContext,
      prefillData,
      readOnlyFields,
      clearFormContext,
      selectedLocalityCode,
      setSelectedLocalityCode,
      localities,
      refreshLocalities,
      clockStatus,
      setClockStatus,
      clockGuard,
      refreshClockGuard,
      appLockReady,
      appLocked,
      appLockConfigured,
      appLockBiometricAvailable,
      appLockBiometricEnabled,
      configureAppLock,
      unlockAppWithPin,
      unlockAppWithBiometrics,
      unlockAppWithPassword,
      changeAppPinWithPassword,
      setAppLockBiometricPreference,
    }),
    [
      locale,
      setLocale,
      user,
      login,
      loginWithQrPayload,
      logout,
      taskDbReady,
      selectedTask,
      showTaskModal,
      taskWorklistRevision,
      closeTaskModal,
      notifyTaskWorklistChanged,
      openTask,
      openFormFromTask,
      openContextualUuf,
      currentTaskContext,
      prefillData,
      readOnlyFields,
      clearFormContext,
      selectedLocalityCode,
      localities,
      clockStatus,
      clockGuard,
      refreshClockGuard,
      refreshLocalities,
      appLockReady,
      appLocked,
      appLockConfigured,
      appLockBiometricAvailable,
      appLockBiometricEnabled,
      configureAppLock,
      unlockAppWithPin,
      unlockAppWithBiometrics,
      unlockAppWithPassword,
      changeAppPinWithPassword,
      setAppLockBiometricPreference,
    ],
  );

  return <FieldAppContext.Provider value={value}>{children}</FieldAppContext.Provider>;
}

export function useFieldApp() {
  const context = useContext(FieldAppContext);
  if (!context) {
    throw new Error("useFieldApp must be used inside FieldAppProvider");
  }
  return context;
}

import { getFormDisplayCode } from "../../lib/formDisplayCodes.js";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useFieldApp } from "../../shell/FieldAppProvider.js";
import { BHQ_EDIT_WINDOW_MS, getBhqEditWindowEligibility, lockBhqEditWindow } from "./bhqEditWindow.js";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import {
  discardExpiredWqVisitorCorrectionDrafts,
  listFormResponseSummaries,
} from "../tasks/taskRepository.js";
import {
  buildSubmissionDisplayItems,
  filterResponses,
  getHhqVisitResultLabel,
  getSubmissionCorrectionCandidates,
  getSubmissionCorrectionClock,
  normalizeFormResponse,
  uniqueOptions,
} from "./formSubmissionHistory.js";
import { useListPaging } from "../../lib/useListPaging.js";
import { useCommittedSearch } from "../../lib/useCommittedSearch.js";
import { ROUTES, navigateTo } from "../../navigation/routes.js";
import {
  canCorrectExcludedWqResponse,
  formatWqVisitorCorrectionRemaining,
  getWqVisitorCorrectionDraftId,
} from "./wqVisitorExclusion.js";

function formatDateTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString();
}

function FilterChip({ label, active, onPress, compact }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.filterChip, compact && styles.filterChipCompact, active && styles.filterChipActive]}
    >
      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>{label}</Text>
    </Pressable>
  );
}

function InlineFilter({ label, value, options, onChange, compact, formatOption = (option) => option }) {
  const choices = ["", ...options];
  return (
    <View style={[styles.inlineFilter, compact && styles.inlineFilterCompact]}>
      <Text style={styles.inlineFilterLabel}>{label}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.inlineFilterChoices}
      >
        {choices.map((option) => {
          const active = String(value || "") === String(option || "");
          return (
            <FilterChip
              key={option || `${label}-all`}
              compact={compact}
              label={option ? formatOption(option) : "All"}
              active={active}
              onPress={() => onChange(option)}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}

function FormCard({ response, nowMs, onEditExcludedWq, bhqWindow, onEditBhq }) {
  const editExpiresAt = Math.min(bhqWindow?.expiresAt ?? Infinity, bhqWindow?.displayExpiresAt ?? Infinity);
  const hasUploadError = response.sync_status === "upload_error" || Boolean(response.sync_error);
  const canEditExcludedWq = bhqWindow?.reason === "missing_record" && canCorrectExcludedWqResponse(response, nowMs);
  const hasCorrectionDraft = Boolean(getWqVisitorCorrectionDraftId(response));
  return (
    <View style={[styles.card, hasUploadError && styles.errorCard]}>
      <View style={styles.cardHeader}>
        <Text style={styles.formBadge}>{getFormDisplayCode(response.form_code)}</Text>
        <View style={styles.cardTitleBlock}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {response.household_id || response.subject_id || response.id}
          </Text>
          <Text style={styles.cardSubtle} numberOfLines={1}>
            {response.form_version ? `Version ${response.form_version}` : "Submitted form"}
          </Text>
        </View>
      </View>

      <View style={styles.detailGrid}>
        <View style={styles.detailItem}>
          <Text style={styles.detailLabel}>Submitted At</Text>
          <Text style={styles.detailValue}>{formatDateTime(response.submitted_at)}</Text>
        </View>
        <View style={styles.detailItem}>
          <Text style={styles.detailLabel}>Sync Status</Text>
          <Text style={styles.detailValue}>{response.sync_status}</Text>
        </View>
        {hasUploadError ? (
          <View style={[styles.detailItem, styles.detailItemWide]}>
            <Text style={styles.detailLabel}>Upload Error</Text>
            <Text style={[styles.detailValue, styles.errorText]}>
              {response.sync_error || "Server rejected this upload"}
            </Text>
          </View>
        ) : null}
        <View style={styles.detailItem}>
          <Text style={styles.detailLabel}>Site</Text>
          <Text style={styles.detailValue}>{response.site_id || "-"}</Text>
        </View>
        <View style={styles.detailItem}>
          <Text style={styles.detailLabel}>Locality</Text>
          <Text style={styles.detailValue}>{response.locality_code || "-"}</Text>
        </View>
      </View>
      {bhqWindow?.eligible && Number.isFinite(editExpiresAt) && editExpiresAt > nowMs ? (
        <Pressable onPress={() => onEditBhq?.(response)} style={styles.editButton}>
          <Text style={styles.editButtonText}>
            {`Edit ${getFormDisplayCode(response.form_code)} once (${Math.ceil((editExpiresAt - nowMs) / 1000)}s remaining)`}
          </Text>
        </Pressable>
      ) : null}
      {canEditExcludedWq ? (
        <Pressable onPress={() => onEditExcludedWq?.(response)} style={styles.editButton}>
          <Text style={styles.editButtonText}>
            {`${hasCorrectionDraft ? "Resume correction" : "Edit"} (${formatWqVisitorCorrectionRemaining(response, nowMs)})`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function HhqHistoryCard({ group }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.formBadge}>{getFormDisplayCode(group.form_code)}</Text>
        <View style={styles.cardTitleBlock}>
          <Text style={styles.cardTitle}>{group.household_id}</Text>
          <Text style={styles.cardSubtle}>
            {group.responses.length === 1 ? "1 uploaded visit" : `${group.responses.length} uploaded visits`}
          </Text>
        </View>
      </View>

      <View style={styles.visitHistory}>
        {group.responses.map((response, index) => (
          <View key={response.id} style={styles.visitRow}>
            <View style={styles.visitLabelBlock}>
              <Text style={styles.visitLabel}>Visit {index + 1}</Text>
              <Text style={styles.visitDate}>{formatDateTime(response.submitted_at)}</Text>
            </View>
            <Text style={styles.visitResult}>
              {getHhqVisitResultLabel(response, index, group.responses.length)}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.scopeRow}>
        <Text style={styles.scopeText}>Site {group.site_id || "-"}</Text>
        <Text style={styles.scopeText}>Locality {group.locality_code || "-"}</Text>
      </View>
    </View>
  );
}

export function FormSubmissionListScreen({ mode }) {
  const { user } = useFieldApp();
  const userId = user?.user_id || user?.id;
  const [bhqWindows, setBhqWindows] = useState({});
  const uploaded = mode === "uploaded";
  const uploadErrors = mode === "uploadErrors";
  const { width } = useWindowDimensions();
  const compact = width < 760;
  const [responses, setResponses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loadRequestRef = useRef(0);
  const expiredEditWindowsRef = useRef(new Set());
  const {
    input: search,
    setInput: setSearch,
    committed: committedSearch,
    awaitingMinimum: searchAwaitingMinimum,
  } = useCommittedSearch();
  const [siteId, setSiteId] = useState("");
  const [formId, setFormId] = useState("");
  const [localityCode, setLocalityCode] = useState("");
  const syncStatus = uploadErrors ? "upload_error" : uploaded ? "synced" : "pending";

  const correctionCandidates = useMemo(
    () => uploaded || uploadErrors ? [] : getSubmissionCorrectionCandidates(responses, Date.now()),
    [responses, uploaded, uploadErrors],
  );
  const { hasLiveCorrection, expiredCorrectionKey } = useMemo(
    () => getSubmissionCorrectionClock(correctionCandidates, nowMs),
    [correctionCandidates, nowMs],
  );

  useFocusEffect(useCallback(() => {
    const openedAt = Date.now();
    const monotonicAt = globalThis.performance?.now?.();
    setNowMs(previous => Math.max(previous, openedAt));
    if (!hasLiveCorrection && !Object.values(bhqWindows).some(window => window.eligible)) return undefined;
    const interval = setInterval(() => {
      const elapsed = Number.isFinite(monotonicAt) ? globalThis.performance.now() - monotonicAt : 0;
      setNowMs(previous => Math.max(previous, Date.now(), openedAt + elapsed));
    }, 1000);
    return () => clearInterval(interval);
  }, [hasLiveCorrection, bhqWindows]));

  useEffect(() => {
    const expired = Object.entries(bhqWindows).filter(([, window]) => {
      const expiresAt = Math.min(window.expiresAt, window.displayExpiresAt ?? Infinity);
      return window.eligible && Number.isFinite(expiresAt) && nowMs >= expiresAt;
    });
    if (!expired.length) return;
    // Once displayed as expired, a clock correction or refresh cannot restore Edit.
    setBhqWindows(current => ({ ...current, ...Object.fromEntries(expired.map(([id, window]) =>
      [id, { ...window, eligible: false, remainingMs: 0, reason: "expired" }])) }));
    for (const [id] of expired) {
      if (expiredEditWindowsRef.current.has(id)) continue;
      expiredEditWindowsRef.current.add(id);
      lockBhqEditWindow(id, "expired").then(result => {
        if (result.reason === "storage_unavailable") {
          expiredEditWindowsRef.current.delete(id);
          console.error("Could not persist the expired editing period.");
        }
      }).catch(error => {
        expiredEditWindowsRef.current.delete(id);
        console.error("Could not close the expired editing period:", error);
      });
    }
  }, [bhqWindows, nowMs]);

  const { siteOptions, formOptions, localityOptions } = useMemo(
    () => ({
      siteOptions: uniqueOptions(responses, "site_id"),
      formOptions: uniqueOptions(responses, "form_code"),
      localityOptions: uniqueOptions(responses, "locality_code"),
    }),
    [responses],
  );
  const filteredResponses = useMemo(
    () =>
      filterResponses(responses, {
        search: committedSearch,
        siteId,
        formId,
        localityCode,
      }),
    [responses, committedSearch, siteId, formId, localityCode],
  );
  const displayItems = useMemo(
    () => (uploaded ? buildSubmissionDisplayItems(filteredResponses) : []),
    [uploaded, filteredResponses],
  );
  const listData = useMemo(
    () =>
      uploaded
        ? displayItems
        : filteredResponses.map((response) => ({
            type: "submission",
            key: response.id,
            response,
          })),
    [uploaded, displayItems, filteredResponses],
  );

  const {
    pagedItems: pagedListData,
    hasMore,
    showMore,
    shown,
    total: pagedTotal,
  } = useListPaging(listData);

  const loadResponses = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    const rows = (await listFormResponseSummaries({ sync_status: syncStatus })).map(normalizeFormResponse);
    const windows = {};
    if (!uploaded && !uploadErrors) {
      for (const response of rows) {
        if (Date.now() - Date.parse(response.submitted_at) >= BHQ_EDIT_WINDOW_MS) continue;
        const checkedAt = Date.now();
        const window = await getBhqEditWindowEligibility(response, { userId });
        windows[response.id] = window.eligible && Number.isFinite(window.remainingMs)
          ? { ...window, displayExpiresAt: Math.min(window.expiresAt, checkedAt + window.remainingMs) }
          : window;
      }
    }
    if (requestId === loadRequestRef.current) {
      setBhqWindows(windows);
      setNowMs(previous => Math.max(previous, Date.now()));
      setResponses(rows);
    }
  }, [syncStatus, uploaded, uploadErrors, userId]);

  useEffect(() => {
    if (!expiredCorrectionKey || uploaded || uploadErrors) return;
    try {
      if (discardExpiredWqVisitorCorrectionDrafts(Date.now()) > 0) {
        loadResponses().catch((error) =>
          console.error("Error refreshing expired WQ correction drafts:", error),
        );
      }
    } catch (error) {
      console.error("Error discarding expired WQ correction drafts:", error);
    }
  }, [expiredCorrectionKey, loadResponses, uploaded, uploadErrors]);

  const editBhq = useCallback(async (response) => {
    const window = await getBhqEditWindowEligibility(response, { userId });
    if (!window.eligible) {
      await loadResponses();
      return;
    }
    navigateTo(`${ROUTES.questionnaireNew(response.form_code)}?taskId=${encodeURIComponent(response.task_id || "")}&correctionResponseId=${encodeURIComponent(response.id)}&openKey=${Date.now()}`);
  }, [loadResponses, userId]);

  const editExcludedWq = useCallback(async (response) => {
    const window = await getBhqEditWindowEligibility(response, { userId });
    if (window.reason !== "missing_record") { await loadResponses(); return; }
    if (!canCorrectExcludedWqResponse(response, Date.now())) {
      loadResponses().catch((error) => console.error("Error refreshing expired correction:", error));
      return;
    }
    const params = [
      `taskId=${encodeURIComponent(response.task_id || "")}`,
      `correctionResponseId=${encodeURIComponent(response.id)}`,
      `openKey=${Date.now()}`,
    ];
    navigateTo(`${ROUTES.questionnaireNew("WQ")}?${params.join("&")}`);
  }, [loadResponses, userId]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(true);
      loadResponses()
        .catch((error) => console.error("Error refreshing form submission history:", error))
        .finally(() => {
          if (active) setLoading(false);
        });
      const subscription = AppState.addEventListener("change", state => {
        if (state === "active") loadResponses().catch(error =>
          console.error("Error refreshing editing periods after resume:", error));
      });
      return () => {
        active = false;
        loadRequestRef.current += 1;
        subscription.remove();
      };
    }, [loadResponses]),
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadResponses();
    } catch (error) {
      console.error("Error refreshing form submission history:", error);
    } finally {
      setRefreshing(false);
    }
  }, [loadResponses]);

  const renderItem = useCallback(
    ({ item }) =>
      item.type === "hhq-history" ? (
        <HhqHistoryCard group={item} />
      ) : (
        <FormCard nowMs={nowMs} onEditExcludedWq={editExcludedWq} response={item.response}
          bhqWindow={bhqWindows[item.response.id]} onEditBhq={editBhq} />
      ),
    [editExcludedWq, editBhq, bhqWindows, nowMs],
  );

  const keyExtractor = useCallback((item) => item.key || item.response?.id, []);

  const listHeader = (
    <>
      <View style={[styles.filterPanel, compact && styles.filterPanelCompact]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.filterRow, compact && styles.filterRowCompact]}
        >
          <TextInput
            style={[styles.searchInput, compact && styles.searchInputCompact]}
            value={search}
            onChangeText={setSearch}
            placeholder="Search"
            placeholderTextColor="#7b8794"
          />
          <InlineFilter
            label="Site"
            value={siteId}
            options={siteOptions}
            onChange={setSiteId}
            compact={compact}
          />
          <InlineFilter
            label="Form"
            value={formId}
            options={formOptions}
            onChange={setFormId}
            compact={compact}
            formatOption={getFormDisplayCode}
          />
          <InlineFilter
            label="Locality"
            value={localityCode}
            options={localityOptions}
            onChange={setLocalityCode}
            compact={compact}
          />
        </ScrollView>
      </View>

      <Text style={styles.countText}>
        {uploaded
          ? `Showing ${displayItems.length} records (${filteredResponses.length} submissions)`
          : filteredResponses.length === 1
            ? "Showing 1 form"
            : `Showing ${filteredResponses.length} of ${responses.length} forms`}
      </Text>
      {searchAwaitingMinimum ? (
        <Text style={styles.searchHint}>Enter at least 3 characters to search.</Text>
      ) : null}
    </>
  );

  const listFooter = hasMore ? (
    <Pressable onPress={showMore} style={styles.showMoreButton}>
      <Text style={styles.showMoreText}>{`Show more (${shown} of ${pagedTotal})`}</Text>
    </Pressable>
  ) : null;

  const listEmpty = (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>
        {responses.length
          ? "No matching forms"
          : uploadErrors
            ? "No upload errors"
            : uploaded
              ? "No uploaded forms"
              : "No completed forms"}
      </Text>
      <Text style={styles.emptyText}>
        {responses.length
          ? "Change or clear filters to see more forms."
          : uploadErrors
            ? "Duplicate or rejected submissions will appear here after Sync Now."
            : uploaded
            ? "Synced submissions will appear here after a successful Sync Now."
            : "Forms will appear here after final submit and before sync upload."}
      </Text>
    </View>
  );

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <View style={[styles.header, compact && styles.headerCompact]}>
        <View style={styles.headerTitleBlock}>
          <Text style={[styles.title, compact && styles.titleCompact]} numberOfLines={1}>
            {uploadErrors ? "Upload Errors" : uploaded ? "Uploaded Forms" : "Completed Forms"}
          </Text>
          <Text style={[styles.subtitle, compact && styles.subtitleCompact]} numberOfLines={2}>
            {uploadErrors
              ? "Forms rejected or held by the server during sync."
              : uploaded
              ? "Forms already uploaded to the server."
              : "Submitted forms waiting for sync upload."}
          </Text>
        </View>
        <Pressable onPress={handleRefresh} style={[styles.refreshButton, compact && styles.refreshButtonCompact]}>
          <Text style={styles.refreshButtonText}>Refresh</Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.emptyState}>
          <ActivityIndicator color="#17202a" />
        </View>
      ) : (
        <FlatList
          data={pagedListData}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
          ListEmptyComponent={listEmpty}
          onEndReached={showMore}
          onEndReachedThreshold={0.5}
          initialNumToRender={20}
          windowSize={7}
          removeClippedSubviews
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: "#eef2f5",
    padding: 10,
    gap: 8,
  },
  wrapCompact: {
    padding: 8,
    gap: 8,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  headerCompact: {
    alignItems: "center",
    gap: 8,
  },
  headerTitleBlock: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 21,
    fontWeight: "900",
    color: "#17202a",
  },
  titleCompact: {
    fontSize: 20,
    lineHeight: 24,
  },
  subtitle: {
    marginTop: 2,
    fontSize: 12,
    color: "#667085",
    fontWeight: "700",
  },
  subtitleCompact: {
    fontSize: 11,
    lineHeight: 14,
    maxWidth: 500,
  },
  refreshButton: {
    minHeight: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    backgroundColor: "#17202a",
  },
  refreshButtonCompact: {
    minWidth: 64,
    minHeight: 32,
    paddingHorizontal: 10,
  },
  refreshButtonText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "800",
  },
  list: {
    gap: 8,
    paddingBottom: 18,
  },
  filterPanel: {
    padding: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
  },
  filterPanelCompact: {
    padding: 6,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: 4,
  },
  filterRowCompact: {
    gap: 6,
  },
  searchInput: {
    minHeight: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#c8d0d9",
    paddingHorizontal: 9,
    color: "#17202a",
    backgroundColor: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
    width: 260,
    maxWidth: 260,
  },
  searchInputCompact: {
    width: 150,
    maxWidth: 150,
    minHeight: 34,
    paddingHorizontal: 10,
    fontSize: 12,
  },
  inlineFilter: {
    minHeight: 48,
    maxWidth: 190,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 8,
    paddingRight: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e4e7ec",
    backgroundColor: "#f8fafc",
  },
  inlineFilterCompact: {
    minHeight: 40,
    maxWidth: 132,
    paddingLeft: 6,
  },
  inlineFilterLabel: {
    color: "#667085",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  inlineFilterChoices: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingRight: 4,
  },
  filterChip: {
    minHeight: 32,
    justifyContent: "center",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#c8d0d9",
    paddingHorizontal: 10,
    backgroundColor: "#ffffff",
  },
  filterChipCompact: {
    minHeight: 28,
    paddingHorizontal: 8,
  },
  filterChipActive: {
    borderColor: "#0369a1",
    backgroundColor: "#e0f2fe",
  },
  filterChipText: {
    color: "#344054",
    fontSize: 13,
    fontWeight: "800",
  },
  filterChipTextActive: {
    color: "#0369a1",
  },
  countText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#667085",
  },
  searchHint: {
    color: "#667085",
    fontSize: 11,
    fontWeight: "700",
  },
  showMoreButton: {
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#c8d0d9",
    backgroundColor: "#ffffff",
    marginTop: 4,
  },
  showMoreText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#0369a1",
  },
  card: {
    gap: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
  },
  errorCard: {
    borderColor: "#fca5a5",
    backgroundColor: "#fff7f7",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  formBadge: {
    minWidth: 44,
    overflow: "hidden",
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 6,
    textAlign: "center",
    color: "#ffffff",
    backgroundColor: "#ef4444",
    fontSize: 12,
    fontWeight: "900",
  },
  cardTitleBlock: {
    flex: 1,
    minWidth: 0,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: "#17202a",
  },
  cardSubtle: {
    marginTop: 1,
    fontSize: 13,
    color: "#667085",
    fontWeight: "700",
  },
  detailGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  detailItem: {
    width: "47%",
    minWidth: 110,
    gap: 2,
    padding: 7,
    borderRadius: 8,
    backgroundColor: "#f8fafc",
  },
  detailItemWide: {
    width: "100%",
  },
  detailLabel: {
    fontSize: 12,
    fontWeight: "900",
    color: "#667085",
    textTransform: "uppercase",
  },
  detailValue: {
    fontSize: 14,
    fontWeight: "800",
    color: "#17202a",
  },
  errorText: {
    color: "#b42318",
  },
  editButton: {
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#1f6feb",
  },
  editButtonText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "900",
  },
  visitHistory: {
    borderTopWidth: 1,
    borderTopColor: "#e4e7ec",
  },
  visitRow: {
    minHeight: 48,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e4e7ec",
  },
  visitLabelBlock: {
    flex: 1,
    minWidth: 0,
  },
  visitLabel: {
    color: "#17202a",
    fontSize: 15,
    fontWeight: "900",
  },
  visitDate: {
    marginTop: 1,
    color: "#667085",
    fontSize: 13,
    fontWeight: "600",
  },
  visitResult: {
    maxWidth: "48%",
    color: "#126b45",
    fontSize: 14,
    fontWeight: "900",
    textAlign: "right",
  },
  scopeRow: {
    flexDirection: "row",
    gap: 18,
  },
  scopeText: {
    color: "#475467",
    fontSize: 13,
    fontWeight: "800",
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCard: {
    gap: 6,
    padding: 18,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: "#17202a",
  },
  emptyText: {
    fontSize: 14,
    lineHeight: 20,
    color: "#667085",
    fontWeight: "700",
  },
});
